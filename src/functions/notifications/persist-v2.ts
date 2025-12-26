import type { EventBridgeEvent } from 'aws-lambda';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { IoTDataPlaneClient, PublishCommand } from '@aws-sdk/client-iot-data-plane';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { sendNotificationEmail } from '../../libs/sendgrid';
import { ActivityType, logActivity } from '../advisors/ledger';
import { sendSms } from '../../../libs/sms';
import { getFrontendBaseUrl } from '../../libs/apiGateway';
import { FIRMS_TABLE, NOTIFICATIONS_TABLE, FIRM_ADMINS_TABLE, ADVISORS_TABLE, CLIENTS_TABLE, STAGE } from '../../../libs/config';

const iotdata = new IoTDataPlaneClient();

const stage = STAGE;

const allowedNotificationPersistTypes = {
  'firm-admin': {
    SIGNER_SIGNED: true,
    ENVELOPE_COMPLETED: true,
    ENVELOPE_DECLINED: true,
    FORM_COMPLETED: true,
    FORM_CANCELLED: true,
    FORM_ASSIGNED: true,
    ENVELOPE_ASSIGNED: true,
  },
  advisor: {
    SIGNER_SIGNED: true,
    ENVELOPE_COMPLETED: true,
    ENVELOPE_DECLINED: true,
    FORM_COMPLETED: true,
    FORM_CANCELLED: true,
    FORM_ASSIGNED: true,
    ENVELOPE_ASSIGNED: true,
  },
  client: {
    FORM_ASSIGNED: true,
    ENVELOPE_ASSIGNED: true,
  },
};

const allowedActivityTypes = [
  ActivityType.ENVELOPE_CREATED,
  ActivityType.ENVELOPE_COMPLETED,
  ActivityType.ENVELOPE_DECLINED,
  ActivityType.SIGNER_SIGNED,
  ActivityType.FORM_COMPLETED,
  ActivityType.FORM_CANCELLED,
  ActivityType.FORM_ASSIGNED,
];

const getDBClient = async (firmId: string, clientId: string) => {
  if (!firmId || !clientId) {
    return null;
  }

  return ddbDocClient.send(new GetCommand({ TableName: CLIENTS_TABLE as string, Key: { firmId, id: clientId } })).then((i) => i.Item);
};

const getFirm = async (firmId: string) => {
  return ddbDocClient.send(new GetCommand({ TableName: FIRMS_TABLE as string, Key: { id: firmId } })).then((i) => i.Item);
};

const getNotificationText = async ({ notificationType, payload, target = '', dbClient }) => {
  let msg = '';

  const reviewer = payload.form?.currentReviewerRole;
  const title = payload.form?.formTitle || payload.templateTitle;

  switch (notificationType) {
    case 'ENVELOPE_CREATED': {
      msg = `An envelope has been sent to ${payload.envelope?.client?.name} by ${payload.envelope?.advisor?.name}.`;
      break;
    }
    case 'SIGNER_SIGNED': {
      msg = `Envelope has been signed by ${payload.name || payload.email}.`;
      break;
    }
    case 'ENVELOPE_COMPLETED': {
      msg = `Envelope ${payload.envelopeId} has been completed.`;
      break;
    }
    case 'ENVELOPE_DECLINED': {
      msg = `Envelope ${payload.envelopeId} has been declined.`;
      break;
    }
    case 'FIRM_SMS_EXPORTED': {
      const arr = payload.Key.split('/');
      const csv = arr[arr.length - 1];
      msg = `Exported SMS with key (${csv}) is ready to be downloaded.`;
      break;
    }
    case 'FORM_COMPLETED': {
      const completedFormClient = payload.form?.reviewers ? payload.form?.reviewers.find((reviewer) => reviewer.type === 'client') : null;

      // get client name from submission data since client is not a reviewer.
      msg = `All reviewers have reviewed the "${payload.templateTitle}" form`;

      const forClient = completedFormClient?.name || completedFormClient?.email;

      if (forClient) {
        msg += ` for ${forClient}.`;
      }

      break;
    }
    case 'FORM_CANCELLED': {
      const cancelledFormClient = payload.form?.reviewers ? payload.form?.reviewers.find((reviewer) => reviewer.type === 'client') : null;

      let email = '';
      let name = '';
      if (!cancelledFormClient?.name && !cancelledFormClient?.email) {
        const client = await getDBClient(payload.form?.firmId, payload.form?.clientId);
        email = client?.email;
        name = client?.name;
      }

      msg = `${payload.templateTitle} form`;

      const forClient = cancelledFormClient?.name || name || cancelledFormClient?.email || email;

      if (forClient) {
        msg += ` for ${forClient}`;
      }

      msg += ` has been cancelled`;

      if (payload.form?.cancelReason) {
        msg += ` for the following reason: ${payload.form?.cancelReason}`;
      }
      break;
    }
    case 'FORM_ASSIGNED': {
      const currentReviewer = payload.form?.reviewers?.find((reviewer) => reviewer.type === reviewer);
      let reviewerName = currentReviewer?.name || currentReviewer?.email;
      if (!reviewerName && reviewer === 'client') {
        reviewerName = dbClient?.name || dbClient?.email;
      }
      if ((reviewer === 'client' && target === 'client') || (reviewer === 'advisor' && target === 'advisor')) {
        msg = `A ${title} form has been assigned to you.`;
      } else if (target === 'firm-admin') {
        msg = `A ${title} form has been assigned to ${reviewerName} (${reviewer}).`;
      }
      break;
    }
    default:
      msg = '';
  }

  return msg;
};

const getAllFirmAdmins = async (firmId: string) => {
  const params = {
    TableName: FIRM_ADMINS_TABLE as string,
    KeyConditionExpression: 'firmId = :firmId',
    ExpressionAttributeValues: {
      ':firmId': firmId,
    },
  };
  return ddbDocClient.send(new QueryCommand(params)).then((r) => r.Items || []);
};

const getAdvisor = async (firmId: string, advisorId: string) => {
  if (!advisorId || !firmId) {
    return null;
  }
  return ddbDocClient.send(new GetCommand({ TableName: ADVISORS_TABLE as string, Key: { firmId, id: advisorId } })).then((i) => i.Item);
};

const notifyAdvisor = async (advisor, client, notificationType, payload, createdAt) => {
  if (!advisor) {
    return;
  }

  const { id, cognitoIdentityId, name, email, firmId, settings: advisorSettings } = advisor;

  const notificationText = await getNotificationText({ notificationType, payload, target: 'advisor', dbClient: client });

  const Item = {
    payload,
    read: false,
    userType: 'advisor',
    notificationType,
    notificationText,
    firmId,
    advisor: {
      id,
      name,
      email,
    },
    client: {
      id: client.id,
      name: client.name,
      email: client.email,
    },
    sub: id,
    id: `${Date.now()}`,
    createdAt,
  };

  await ddbDocClient.send(new PutCommand({ TableName: NOTIFICATIONS_TABLE, Item }));

  if (cognitoIdentityId) {
    await Promise.all([
      iotdata.send(
        new PublishCommand({ topic: `${stage}/${cognitoIdentityId}/${notificationType}`, payload: JSON.stringify(payload), qos: 0 }),
      ),
      iotdata.send(
        new PublishCommand({
          topic: `${stage}/${cognitoIdentityId}/NOTIFICATION_CREATED`,
          payload: JSON.stringify(Item),
          qos: 0,
        }),
      ),
    ]);
  }

  let shouldSendEmail = advisorSettings?.emailOn?.[notificationType];
  if (shouldSendEmail && notificationType === 'FORM_COMPLETED' && payload.isSigningEvent) {
    shouldSendEmail = false;
  }

  if (shouldSendEmail && notificationType === 'FORM_ASSIGNED' && !notificationText.includes('form has been assigned to you.')) {
    shouldSendEmail = false;
  }

  if (allowedActivityTypes.includes(notificationType) && notificationText) {
    const description =
      notificationType === ActivityType.FORM_ASSIGNED
        ? `A form (${payload.form?.formTitle}) has been assigned to advisor (${name})`
        : notificationText;
    await logActivity({
      firmId,
      advisorId: id,
      description,
      details: { clientId: client.id, formId: payload.form?.id, advisorEmail: email },
      type: notificationType,
    });
  }

  if (shouldSendEmail) {
    console.log('Sending notification email to advisor');
    await sendNotificationEmail({
      name,
      email,
      notificationText,
      firmId,
      advisorId: id,
      buttonUrl: notificationType === 'FORM_ASSIGNED' ? `/forms/${payload.form.id}` : '',
      buttonText: notificationType === 'FORM_ASSIGNED' ? `Go to the assigned Form` : '',
      sender: {
        name: 'Finpace',
        email: 'help@finpace.com',
      },
      sourceFunction: 'notifications/persist',
    });

    if (advisor.phoneNumber) {
      console.log('Sending notification sms to firm-admin');
      const finalTxt =
        notificationType === 'FORM_ASSIGNED'
          ? `${notificationText} Go to the assigned Form: ${getFrontendBaseUrl(firmId)}/forms/${payload.form.id}`
          : notificationText;
      await sendSms({
        message: finalTxt,
        recipientPhoneNumber: advisor.phoneNumber,
      });
    }
  }
};

const notifyClient = async (firm, advisor, client, notificationType, payload, createdAt) => {
  const { cognitoIdentityId, name, email, settings: clientSettings, isProspect } = client;
  const notificationText = await getNotificationText({ notificationType, payload, target: 'client', dbClient: client });
  const id = `${Date.now()}`;
  const Item = {
    payload,
    userType: 'client',
    read: false,
    notificationType,
    firmId: firm.id,
    advisor: {
      id: advisor.id,
      name: advisor.name,
      email: advisor.email,
    },
    client: {
      id: client.id,
      name: client.name,
      email: client.email,
    },
    sub: client.id,
    id,
    createdAt,
  };

  if (allowedNotificationPersistTypes.client[notificationType]) {
    await ddbDocClient.send(new PutCommand({ TableName: NOTIFICATIONS_TABLE, Item }));
  }

  if (cognitoIdentityId) {
    await Promise.all([
      iotdata.send(
        new PublishCommand({
          topic: `${stage}/${cognitoIdentityId}/${notificationType}`,
          payload: JSON.stringify(payload),
          qos: 0,
        }),
      ),
      iotdata.send(
        new PublishCommand({
          topic: `${stage}/${cognitoIdentityId}/NOTIFICATION_CREATED`,
          payload: JSON.stringify(Item),
          qos: 0,
        }),
      ),
    ]);
  }

  let shouldSendEmail = clientSettings?.emailOn?.[notificationType];
  if (shouldSendEmail && notificationType === 'FORM_COMPLETED' && payload.isSigningEvent) {
    shouldSendEmail = false;
  }

  if (shouldSendEmail && notificationType === 'FORM_ASSIGNED' && !notificationText.includes('form has been assigned to you.')) {
    shouldSendEmail = false;
  }

  if (notificationText?.includes('form has been assigned to you.') && notificationType === 'FORM_ASSIGNED') {
    await logActivity({
      firmId: firm.id,
      advisorId: advisor.id,
      description: `A form (${payload.form?.formTitle}) has been assigned to client (${name})`,
      details: { clientId: client.id, formId: payload.form?.id, clientEmail: email },
      type: notificationType,
    });
  }

  if (shouldSendEmail && notificationType === 'ENVELOPE_CREATED') {
    shouldSendEmail = false;
  }

  if (shouldSendEmail) {
    if (isProspect && firm.settings?.emails?.prospects === false) {
      console.log('Skipping sending email: Prospect email is disabled for this firm');
      shouldSendEmail = false;
    }

    if (!isProspect && firm.settings?.emails?.clients === false) {
      console.log('Skipping sending email: Client email is disabled for this firm');
      shouldSendEmail = false;
    }
  }

  if (shouldSendEmail) {
    console.log('Sending notification email to client');
    await sendNotificationEmail({
      name,
      email,
      advisorId: advisor.id,
      notificationText,
      sender: {
        name: advisor?.name,
        email: advisor?.email,
      },
      firmId: firm.id,
      clientId: client.id,
      buttonUrl: notificationType === 'FORM_ASSIGNED' ? `/forms/${payload.form.id}` : '',
      buttonText: notificationType === 'FORM_ASSIGNED' ? `Go to the assigned Form` : '',
      sourceFunction: 'notifications/persist',
    });

    if (client.phoneNumber) {
      console.log('Sending notification sms to firm-admin');
      const finalTxt =
        notificationType === 'FORM_ASSIGNED'
          ? `${notificationText} Go to the assigned Form: ${getFrontendBaseUrl(firm.id)}/forms/${payload.form.id}`
          : notificationText;
      await sendSms({
        message: finalTxt,
        recipientPhoneNumber: client.phoneNumber,
      });
    }
  }
};

export const handler = async (event: EventBridgeEvent<string, Record<string, any>>) => {
  console.log('persist event %o', event);

  const { payload, notificationType, firmId, advisorId, clientId } = event.detail;
  const createdAt = new Date().toISOString();

  const [firmAdmins, firm, advisor, client] = await Promise.all([
    getAllFirmAdmins(firmId),
    getFirm(firmId),
    getAdvisor(firmId, advisorId),
    getDBClient(firmId, clientId),
  ]);

  const notificationText = await getNotificationText({ notificationType, payload, target: 'firm-admin', dbClient: client });
  for (const firmAdmin of firmAdmins) {
    if (firmAdmin.id === advisorId) {
      // we should not send notification to firm advisor who is also the advisor for this notification.
      continue;
    }

    console.log(`Processing firm-admin with id: ${firmAdmin.id}`);
    const id = `${Date.now()}`;
    const Item = {
      payload,
      userType: 'firm-admin',
      read: false,
      notificationType,
      firmId,
      advisor: {
        id: advisor?.id,
        name: advisor?.name,
        email: advisor?.email,
      },
      client: {
        id: client?.id,
        name: client?.name,
        email: client?.email,
      },
      sub: firmAdmin.id,
      id,
      createdAt,
    };

    if (allowedNotificationPersistTypes['firm-admin'][notificationType]) {
      await ddbDocClient.send(new PutCommand({ TableName: NOTIFICATIONS_TABLE, Item }));
    }

    if (firmAdmin.cognitoIdentityId) {
      await iotdata.send(
        new PublishCommand({
          topic: `${stage}/${firmAdmin.cognitoIdentityId}/NOTIFICATION_CREATED`,
          payload: JSON.stringify(Item),
          qos: 0,
        }),
      );
    }

    let shouldSendEmail = firmAdmin.settings?.emailOn?.[notificationType];
    if (shouldSendEmail && notificationType === 'FORM_COMPLETED' && payload.isSigningEvent) {
      shouldSendEmail = false;
    }

    if (shouldSendEmail && notificationType === 'FORM_ASSIGNED' && !notificationText.includes('form has been assigned to you.')) {
      shouldSendEmail = false;
    }

    if (shouldSendEmail) {
      console.log('Sending notification email to firm-admin');
      await sendNotificationEmail({
        name: firmAdmin.name,
        email: firmAdmin.email,
        advisorId,
        notificationText,
        sender: {
          name: 'Finpace',
          email: 'help@finpace.com',
        },
        firmId,
        buttonUrl: notificationType === 'FORM_ASSIGNED' ? `/forms/${payload.form.id}` : '',
        buttonText: notificationType === 'FORM_ASSIGNED' ? `Go to the assigned Form` : '',
        sourceFunction: 'notifications/persist',
      });

      if (firmAdmin.phoneNumber) {
        console.log('Sending notification sms to firm-admin');
        const finalTxt =
          notificationType === 'FORM_ASSIGNED'
            ? `${notificationText} Go to the assigned Form: ${getFrontendBaseUrl(firmId)}/forms/${payload.form.id}`
            : notificationText;
        await sendSms({
          message: finalTxt,
          recipientPhoneNumber: firmAdmin.phoneNumber,
        });
      }
    }
  }

  if (advisor && allowedNotificationPersistTypes.advisor[notificationType]) {
    console.log('Sending notification to advisor');
    await notifyAdvisor(advisor, client, notificationType, payload, createdAt);
  }

  if (client && allowedNotificationPersistTypes.client[notificationType]) {
    console.log('Sending notification to client');
    await notifyClient(firm, advisor, client, notificationType, payload, createdAt);
  }
};
