import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { v4 as uuidv4 } from 'uuid';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { formatFunctionResponse, getFrontendBaseUrl, sendFunctionError } from '../../../libs/apiGateway';
import { Integrations } from '../../models/integrations';
import { DocusignCred } from '../../models/docusign';
import genericConfig from '../../docusign/bitsy.default.json';
import { createEnvelope } from '../../docusign';
import { sendNotificationEmail } from '../../libs/sendgrid';
import { createFinpaceEnvelope } from '../../docusign/finpace';
import { ActivityType, logActivity } from '../advisors/ledger';
import {
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  MessageActionType,
} from '@aws-sdk/client-cognito-identity-provider';
import { DEFAULT_NOTIFICATION_EMAIL_SETTINGS } from '../../constants/notifications';
import { sendSms } from '../../../libs/sms';
import {
  AWS_REGION,
  TEMPLATES_TABLE,
  FIRM_INTEGRATIONS_TABLE,
  STAGE,
  ENVELOPES_TABLE,
  CDN,
  CLIENTS_TABLE,
  STORAGE_BUCKET,
  USER_POOL_ID,
  FIRM_ADMINS_TABLE,
} from '../../../libs/config';
import { savePdfForEnvelope } from './download-document';
import { ChangeLevel, notify, postEnvelopeProcessingEvent } from '../../../libs/pub';
import { generateStrongPassword, getCognitoUser } from '../../../libs/utils';

const bitsyConfig = genericConfig[STAGE as string];

const cognito = new CognitoIdentityProviderClient();
const s3 = new S3Client({
  region: AWS_REGION,
});

const getOrCreateClient = async (client, firmId, advisorId) => {
  const { Users } = await cognito.send(new ListUsersCommand({ UserPoolId: USER_POOL_ID as string, Filter: `email = "${client.email}"` }));

  if (Users?.length) {
    console.log(`Client (${client.email}) already existed`);
    return Users[0].Attributes?.find((att) => att.Name === 'sub')?.Value;
  }

  const tempPassword = generateStrongPassword();
  const newUserId = uuidv4();
  const params = {
    UserPoolId: USER_POOL_ID as string,
    Username: newUserId,
    TemporaryPassword: tempPassword,
    // DesiredDeliveryMediums: ['EMAIL'],
    MessageAction: MessageActionType.SUPPRESS, // send via send grid
    UserAttributes: [
      {
        Name: 'email',
        Value: client.email,
      },
      {
        Name: 'email_verified',
        Value: 'true',
      },
      {
        Name: 'custom:firmId',
        Value: firmId,
      },
      {
        Name: 'custom:role',
        Value: 'client',
      },
      {
        Name: 'custom:advisorId',
        Value: advisorId,
      },
    ],
  };

  if (client.name) {
    params.UserAttributes.push({
      Name: 'name',
      Value: client.name,
    });
  }

  const data = await cognito.send(new AdminCreateUserCommand(params));
  const cognitoUsername = data.User?.Username;
  const sub = data.User?.Attributes?.filter((att) => att.Name === 'sub')[0].Value;

  const promises: Promise<unknown>[] = [];

  const newUser = {
    id: sub,
    email: client.email,
    firmId,
    advisorId,
    name: client.name,
    cognitoUsername,
    cognitoIdentityId: '',
    status: 'active',
    isVerified: true,
    source: 'envelope-create',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    settings: {
      emailOn: DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
      suppressEmails: false,
    },
  };

  promises.push(ddbDocClient.send(new PutCommand({ TableName: CLIENTS_TABLE as string, Item: newUser })));

  promises.push(
    cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: USER_POOL_ID as string,
        Username: client.email,
        Password: tempPassword,
        Permanent: true,
      }),
    ),
  );

  await Promise.all(promises);
  return sub;
};

const deleteAdvisorDocs = async (payload) => {
  const { advisorDocs } = payload;
  if (!advisorDocs?.length) {
    return;
  }

  console.time('deleting advisor docs');
  await Promise.all(
    advisorDocs.map((doc) =>
      s3
        .send(
          new DeleteObjectCommand({
            Bucket: STORAGE_BUCKET as string,
            Key: `public/${doc.link}`,
          }),
        )
        .catch((err) => {
          console.error(`Could not delete advisor doc - ${doc.link}`, err);
        }),
    ),
  );

  console.timeEnd('deleting advisor docs');
};

// Fetch all firm admins for cc logic
const downloadAllFirmAdmins = async (firmId: string) => {
  return ddbDocClient
    .send(
      new QueryCommand({
        TableName: FIRM_ADMINS_TABLE as string,
        KeyConditionExpression: 'firmId = :firmId',
        ExpressionAttributeValues: {
          ':firmId': firmId,
        },
      }),
    )
    .then((res) => res.Items || []);
};

type Recipient = {
  status?: string;
  role?: string;
  roleName: string;
  recipientId: string;
  name: string;
  email: string;
  phoneNumber?: string;
};

export const sendSigningEmailtoNextRecipientForDocubuild = async ({
  firmId,
  formTitle,
  advisorId,
  envelopeId,
  recipients,
  senderName,
  senderEmail,
}): Promise<void> => {
  const pendingSigners = (Object.values(recipients || {}) as Recipient[])
    .filter((r: Recipient) => r.status !== 'completed' && r.role !== 'cc')
    .sort((a: Recipient, b: Recipient) => parseInt(a.recipientId) - parseInt(b.recipientId));

  if (pendingSigners.length === 0) {
    return;
  }

  const recipient = pendingSigners[0] as Recipient;

  console.log('sending email to next recipient', recipient);

  let notificationText;
  if (recipient.roleName === 'client_1' || recipient.roleName === 'client_2') {
    notificationText = `Dear ${recipient.name}, <br>You have been assigned to sign a form (${formTitle}) by ${senderName || 'your advisor'}. Please review and sign the document by clicking the button below. <br>If you have any questions, please reach out to your advisor. <br>Thank you!`;
  } else {
    notificationText = `Dear ${recipient.name}, <br>It's your turn to sign the form (${formTitle}). Please review and sign the document by clicking the button below. <br>If you have any questions, please reach out to your support team. <br>Thank you!`;
  }

  // Build CC list
  const ccEmails: string[] = [];
  const seen: Record<string, boolean> = {};
  const addCc = (email?: string) => {
    if (!email) return;
    if (email.toLowerCase() === (recipient.email || '').toLowerCase()) return; // don't cc the primary recipient
    const key = email.toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    ccEmails.push(email);
  };

  // Always CC advisor when sending to client_1 or client_2
  if (recipient.roleName === 'client_1' || recipient.roleName === 'client_2') {
    addCc(senderEmail);
  }

  // CC firm-admins with FORM_ASSIGNED turned on
  try {
    const firmAdmins = await downloadAllFirmAdmins(firmId);
    for (const admin of firmAdmins) {
      if (admin?.settings?.emailOn?.FORM_ASSIGNED) {
        addCc(admin.email);
      }
    }
  } catch (e) {
    console.warn('Could not fetch firm admins for CC', e);
  }

  await sendNotificationEmail({
    name: recipient.name,
    email: recipient.email,
    notificationText,
    firmId,
    advisorId,
    cc: ccEmails,
    buttonUrl: `/envelopes/${envelopeId}/${recipient.roleName}?userInfo=${Buffer.from(
      JSON.stringify({ email: recipient.email, name: recipient.name }),
    ).toString('base64')}`,
    buttonText: `Sign Now`,
    sender: {
      name: senderName,
      email: senderEmail,
      id: advisorId,
    },
    subject: `Sign ${formTitle} now`,
    sourceFunction: 'sendSigningEmailtoNextRecipientForDocubuild',
  });

  if (recipient.phoneNumber) {
    let prefixText;
    if (recipient.roleName === 'client_1' || recipient.roleName === 'client_2') {
      prefixText = `Please sign the document sent by ${senderName || 'your advisor'}`;
    } else {
      prefixText = `It's your turn to sign the form (${formTitle})`;
    }
    await sendSms({
      recipientPhoneNumber: recipient.phoneNumber,
      message: `${prefixText} here: ${getFrontendBaseUrl(firmId)}/envelopes/${envelopeId}/${recipient.roleName}`,
    });
  }
};

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  console.log('event body', event.body);
  try {
    const reqUser = await getCognitoUser(event);

    const { firmId } = reqUser;
    const payload = JSON.parse(event.body as string);

    payload.firm.id = firmId;
    payload.advisor.id = payload.advisor.id || reqUser.sub;

    const { templateId, deliveryMethod, client, advisor, preview, firm, disclosureDocs, formId, compositeTemplates, formTitle } = payload;

    if (!preview && !['email', 'embedded'].includes(deliveryMethod)) {
      return sendFunctionError(400, { error: 'deliveryMethod should be either email or embedded.' });
    }

    if (!payload.client.id) {
      return sendFunctionError(400, { error: 'client.id should be present.' });
    }

    if (preview) {
      payload.deliveryMethod = 'email';
    }

    if (!compositeTemplates?.length) {
      return sendFunctionError(400, { error: 'compositeTemplates should be present.' });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const compositeTemplatePromises: any[] = [];

    // TODO: might be some room for perf improvements,
    // if there are multiple templates with same id, we can fetch them only once
    for (const compositeTemplate of compositeTemplates) {
      compositeTemplatePromises.push(
        ddbDocClient
          .send(new GetCommand({ TableName: TEMPLATES_TABLE as string, Key: { firmId: firmId, id: compositeTemplate.templateId } }))
          .then((res) => ({
            ...res.Item,
            templateId: compositeTemplate.templateId,
            signers: res.Item?.signers || compositeTemplate.signers,
          })),
      );
    }

    const compositeTemplatesWithDetails = await Promise.all(compositeTemplatePromises);

    for (let i = 0; i < compositeTemplatesWithDetails.length; i++) {
      compositeTemplates[i] = {
        ...compositeTemplates[i],
        ...compositeTemplatesWithDetails[i],
      };
    }

    // useDocusign is true if each template has useDocusign as true or undefined, but not false
    const useDocusign = compositeTemplates.every((template) => template.useDocusign !== false);
    if (!useDocusign && compositeTemplates.length > 1) {
      return sendFunctionError(400, { error: 'Multiple templates are not supported when useDocusign is false for any of the template.' });
    }

    // isDocGen is true if any of the template has isDocGen as true
    const isDocGen = compositeTemplates.some((template) => template.isDocGen);
    if (isDocGen && compositeTemplates.length > 1) {
      return sendFunctionError(400, { error: 'Multiple templates are not supported when isDocGen is true for any of the template.' });
    }

    const { dsTemplateType, includeDisclosures, sendDisclosuresWhen, title, signingEventType } = compositeTemplates[0];

    if (includeDisclosures && !disclosureDocs?.length) {
      return sendFunctionError(400, { error: 'Please provide disclosureDocs.' });
    }

    let finalTitle = formTitle;

    if (!finalTitle) {
      finalTitle = title;
      const totalCompositeTemplates = compositeTemplates.length;
      if (totalCompositeTemplates > 1) {
        finalTitle = `${title} and ${totalCompositeTemplates - 1} others`;
      }
    }

    compositeTemplates[0].title = finalTitle;

    let credentials: DocusignCred = {
      accountId: bitsyConfig.accountId,
      rsaKey: bitsyConfig.rsaKey,
      clientId: bitsyConfig.clientId,
      impersonatedUserGuid: bitsyConfig.impersonatedUserGuid,
      brandId: bitsyConfig.defaultBrandId,
      basePath: bitsyConfig.basePath,
    };

    if (useDocusign && dsTemplateType === 'firm') {
      const docusignIntegration = await ddbDocClient
        .send(new GetCommand({ TableName: FIRM_INTEGRATIONS_TABLE as string, Key: { firmId, id: Integrations.docusign } }))
        .then((res) => res['Item']);

      if (!docusignIntegration) {
        console.error('Template type is firm but integration not found');
        return sendFunctionError(400, { error: 'Template type is firm but integration not found.' });
      }

      const { accountId, rsaKey, clientId, impersonatedUserGuid, brandId, basePath } = docusignIntegration;
      console.info('Found firm integration...');

      credentials = {
        accountId,
        rsaKey,
        clientId,
        impersonatedUserGuid,
        brandId,
        basePath,
      };
    }

    const { envelope, recipients } = useDocusign
      ? await createEnvelope(credentials, compositeTemplates[0], payload)
      : await createFinpaceEnvelope(compositeTemplates[0], payload);

    let secondInvestorId;
    if (recipients['client_2']) {
      // get or create client_2
      secondInvestorId = await getOrCreateClient(recipients['client_2'], firmId, advisor.id);
    }

    const pdfKey = `public/firms/${firmId}/envelopes/${envelope.envelopeId}/pdfs/document-${Date.now()}.pdf`;
    const now = new Date().toISOString();
    const item = {
      firmId,
      formId,
      useDocusign,
      signingEventType,
      id: envelope.envelopeId,
      clientId: client.id,
      secondInvestorId,
      advisorId: advisor.id,
      status: envelope.status,
      recipients,
      createdAt: now,
      sentAt: preview ? undefined : now,
      deliveryMethod: payload.deliveryMethod,
      templateId: templateId || compositeTemplates?.[0]?.templateId,
      pdfUrl: signingEventType === 'finpaceSign' ? `${CDN}/${pdfKey}` : undefined,
      templateType: dsTemplateType,
      formTitle: finalTitle,
      client: {
        name: client.name,
        email: client.email,
        id: client.id,
        cognitoIdentityId: client.cognitoIdentityId,
      },
      advisor: {
        name: advisor.name,
        email: advisor.email,
        id: advisor.id,
        cognitoIdentityId: advisor.cognitoIdentityId,
      },
      firm: {
        name: firm.name,
        email: firm.email,
        id: firmId,
      },
      disclosureSettings: {
        sendDisclosuresWhen,
        disclosureDocs: includeDisclosures ? disclosureDocs : [],
      },
      previewPayload: preview ? JSON.parse(event.body as string) : undefined,
    };

    await ddbDocClient.send(
      new PutCommand({
        TableName: ENVELOPES_TABLE as string,
        Item: item,
      }),
    );

    const promises: Promise<unknown>[] = [deleteAdvisorDocs(payload)];

    if (signingEventType === 'finpaceSign') {
      promises.push(savePdfForEnvelope(firmId, item.advisorId, item.clientId, formId, item.templateId, item.id, pdfKey));
    }

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { previewPayload, ...restofTheFields } = item;

    if (!preview) {
      promises.push(
        ...[
          notify({
            notificationType: 'ENVELOPE_CREATED',
            payload: { envelope: restofTheFields, templateId, templateTitle: finalTitle },
            firmId,
            changeLevel: ChangeLevel.Client,
            advisorId: advisor.id,
            clientId: client.id,
            sourceFunction: context.functionName,
          }),
          logActivity({
            firmId,
            advisorId: advisor.id,
            description: `Envelope created for client ${client.name} by advisor ${advisor.name}`,
            details: {
              envelopeId: item.id,
              templateId,
              formId,
              templateTitle: finalTitle,
              clientName: client.name,
              formTitle: finalTitle,
              advisorName: advisor.name,
              recipients,
              clientEmail: client.email,
              advisorEmail: advisor.email,
              clientId: client.id,
              advisorId: advisor.id,
            },
            type: ActivityType.ENVELOPE_CREATED,
          }),
          postEnvelopeProcessingEvent({ ...JSON.parse(event.body as string), formTitle: finalTitle, envelopeId: item.id, firmId }),
        ],
      );

      if (!useDocusign && deliveryMethod === 'email') {
        // send email using sendgrid to the eligible recipients
        promises.push(
          sendSigningEmailtoNextRecipientForDocubuild({
            firmId,
            envelopeId: item.id,
            formTitle: finalTitle,
            advisorId: advisor.id,
            recipients,
            senderName: advisor.name,
            senderEmail: advisor.email,
          }),
        );
      }
    }

    await Promise.all(promises);
    return formatFunctionResponse(restofTheFields);
  } catch (err) {
    console.error(err);
    return sendFunctionError(err?.response?.status || 500, {
      error: err.response?.body?.message || err.response?.data?.message || err.message,
    });
  }
};
