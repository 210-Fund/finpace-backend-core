import { v4 as uuidv4 } from 'uuid';
import { isArray } from 'lodash';
import { PutCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  CognitoIdentityProviderClient,
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  AdminGetUserCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { generateStrongPassword, splitName } from '../../../../libs/utils';
import { DEFAULT_NOTIFICATION_EMAIL_SETTINGS } from '../../constants/notifications';
import { ActivityType, logActivity } from '../../libs/ledger';
import { validatePublicCreate } from '../../libs/abuse-guards';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { ddbDocClient } from '../../../../libs/ddbDocClient';

import {
  CLIENTS_TABLE,
  ADVISORS_TABLE,
  FORMS_TABLE,
  TEMPLATES_TABLE,
  USER_POOL_ID,
  AWS_REGION,
  STORAGE_BUCKET,
} from '../../../../libs/config';
import { sendNotificationEmail } from '../../../../src/libs/sendgrid';

const cognito = new CognitoIdentityProviderClient({
  region: AWS_REGION,
});

const s3 = new S3Client({});

const flattenComponents = (components, clientObj) => {
  const flattenedComponents: Set<string> = new Set();

  function flattenComponentsRecursively(component) {
    if (component?.conditional?.when) {
      const value = clientObj[component?.conditional?.when];

      if (typeof value === 'object') {
        // I need to remove if value is not eq and show
        if (component?.conditional?.show === true) {
          if (!value?.[component?.conditional?.eq]) {
            return;
          }
        } else if (component?.conditional?.show === false) {
          if (value?.[component?.conditional?.eq]) {
            return;
          }
        }
      }

      if (typeof value !== 'object') {
        if (component?.conditional?.show) {
          if (String(value) !== String(component?.conditional?.eq)) {
            return;
          }
        } else {
          if (String(value) === String(component?.conditional?.eq)) {
            return;
          }
        }
      }
    }

    if (component?.key) {
      if (component.type === 'datagrid') {
        flattenedComponents.add(component?.key);
        return;
      }
      flattenedComponents.add(component?.key);
    }

    if (isArray(component?.components)) {
      for (const nestedComponent of component?.components || []) {
        flattenComponentsRecursively(nestedComponent);
      }
    }
    if (isArray(component?.columns)) {
      for (const nestedComponent of component?.columns || []) {
        flattenComponentsRecursively(nestedComponent);
      }
    }
    if (isArray(component?.rows)) {
      for (const nestedColumn of component?.rows || []) {
        if (isArray(nestedColumn)) {
          for (const nestedComponent of nestedColumn) {
            flattenComponentsRecursively(nestedComponent);
          }
        }
      }
    }
  }

  for (const component of components) {
    flattenComponentsRecursively(component);
  }

  return flattenedComponents;
};

const filterObjectBySet = (clientObj, keysSet: Set<string>) => {
  const initSubmittion: NonNullable<unknown> = {};

  // Iterate over the object's keys
  for (const key of Array.from(keysSet)) {
    if (clientObj[key] !== undefined) {
      initSubmittion[key] = clientObj[key];
    } else if (key?.split('.')?.length > 1) {
      const keySplit = key.split('.')[0];
      if (clientObj[keySplit] !== undefined && initSubmittion[keySplit] === undefined) {
        initSubmittion[keySplit] = clientObj[keySplit];
      }
    }
  }

  return initSubmittion;
};

const prefillFieldsFromBitsy = (client, templateFields) => {
  if (!client || !Object.keys(client).length) {
    return {};
  }

  const { custom, ...rest } = client;

  const newObj = {
    ...custom,
    ...rest,
  };

  return filterObjectBySet(newObj, flattenComponents(templateFields, newObj));
};

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const { firmId, advisorId, templateId, clientName, clientEmail } = JSON.parse(event.body as string);

  const guard = validatePublicCreate({ firmId, advisorId, templateId, clientName, clientEmail });
  if (!guard.ok) {
    console.warn(
      'public-create.reject reason=%s status=%d firmId=%s advisorId=%s templateId=%s sourceIp=%s',
      guard.reason,
      guard.status,
      typeof firmId === 'string' ? firmId : '<invalid>',
      typeof advisorId === 'string' ? advisorId : '<invalid>',
      typeof templateId === 'string' ? templateId : '<invalid>',
      event.requestContext?.identity?.sourceIp ?? 'unknown',
    );
    return sendError(guard.status, { error: guard.userMessage });
  }

  const names = splitName(clientName);

  const tempPassword = generateStrongPassword();
  const newUserId = uuidv4();

  const promises = [
    ddbDocClient.send(new GetCommand({ TableName: ADVISORS_TABLE as string, Key: { firmId, id: advisorId } })).then((r) => r.Item),
    ddbDocClient.send(new GetCommand({ TableName: TEMPLATES_TABLE as string, Key: { firmId, id: templateId } })).then((r) => r.Item),
    s3
      .send(
        new GetObjectCommand({
          Bucket: STORAGE_BUCKET,
          Key: `firms/${firmId}/templates/${templateId}.json`,
        }),
      )
      .then(async (res) => {
        const response = await res.Body?.transformToString('utf8');
        return JSON.parse(response!);
      })
      .catch((err) => {
        console.error(`Could not fetch fields and dsFieldMapping for ${templateId}`, err);
        return JSON.stringify({});
      }),
  ];

  const [advisor, template, templateJson] = await Promise.all(promises);

  if (!advisor) {
    return sendError(404, { error: 'advisor not found.' });
  }

  if (!template) {
    return sendError(404, { error: 'template not found.' });
  }

  let clientId;
  let existingClient;
  try {
    const data = await cognito.send(
      new AdminCreateUserCommand({
        UserPoolId: USER_POOL_ID,
        Username: newUserId,
        TemporaryPassword: tempPassword,
        // DesiredDeliveryMediums: ['EMAIL'],
        MessageAction: 'SUPPRESS', // send via send grid
        UserAttributes: [
          {
            Name: 'email',
            Value: clientEmail,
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
          {
            Name: 'name',
            Value: clientName,
          },
        ],
      }),
    );

    await cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: USER_POOL_ID,
        Username: clientEmail,
        Password: tempPassword,
        Permanent: true,
      }),
    );

    clientId = data.User?.Attributes?.filter((att) => att.Name === 'sub')[0].Value;
    const newUser = {
      id: clientId,
      email: clientEmail,
      firmId,
      advisorId,
      ...names,
      name: clientName,
      cognitoUsername: data.User?.Username,
      cognitoIdentityId: '',
      status: 'active',
      isProspect: true,
      isVerified: false,
      source: 'public-form',
      createdAt: new Date().toISOString(),
      settings: {
        emailOn: {
          ...DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
          FORM_CANCELLED: false,
        },
        suppressEmails: false,
      },
    };

    await ddbDocClient.send(
      new PutCommand({
        TableName: CLIENTS_TABLE,
        Item: newUser,
      }),
    );

    // await sendDisclosureEmail({
  } catch (err) {
    if (err.__type === 'UsernameExistsException') {
      console.error(`user (${clientEmail}) already exists.`);
      const data = await cognito.send(
        new AdminGetUserCommand({
          UserPoolId: USER_POOL_ID,
          Username: clientEmail,
        }),
      );

      clientId = data.UserAttributes?.filter((att) => att.Name === 'sub')[0].Value;
      existingClient = await ddbDocClient
        .send(
          new GetCommand({
            TableName: CLIENTS_TABLE,
            Key: { id: clientId, firmId },
          }),
        )
        .then((r) => r.Item || {});

      console.info(`found user from pool: (${clientEmail})`);
    } else {
      console.error(`client creation failed`, err);
    }
  }

  const dateSent = new Date().toISOString();
  const formId = uuidv4();

  const item = {
    firmId,
    id: formId,
    templateId,
    advisorId,
    clientId,
    createdAt: dateSent,
    currentReviewerRole: 'client',
    advisorReviewedPages: [],
    clientReviewedPages: [],
    formTitle: template.title,
    isSigningEvent: template.signingEvent,
    isDataSecureInPublicForms: template.isDataSecureInPublicForms,
    status: 'draft',
    isPublic: true,
    reviewers: [],
    compositeTemplates: [
      {
        templateId,
        signers: ['client_1', 'client_2', 'advisor'],
      },
    ],
    submission: {
      [`${templateId}::0`]: {
        ...prefillFieldsFromBitsy(existingClient, templateJson.fields),
        ...names,
        name: clientName,
        email: clientEmail,
      },
    },
  };

  await Promise.all([
    ddbDocClient.send(
      new PutCommand({
        TableName: FORMS_TABLE,
        Item: item,
      }),
    ),
    sendNotificationEmail({
      name: clientName,
      email: clientEmail,
      sender: {
        name: advisor?.name,
        email: advisor?.email,
      },
      firmId,
      advisorId,
      clientId,
      subject: 'Complete the form you started',
      buttonText: 'Complete Form',
      buttonUrl: `/forms/${formId}`,
      sourceFunction: context.functionName,
      notificationText: `We are sharing a quick link to the form you started on our system. We know sometimes you accidentally close a browser or get distracted, so click the link below to finish the form at anytime. <br><br>
If you already completed it, then have a great day and sorry for bothering you. Please note that you need to be logged in to your account to resume the form.`,
    }),
    logActivity({
      firmId,
      advisorId,
      description: `Public Form created for ${clientName}, ${clientEmail}`,
      details: {
        formId,
        clientId,
        templateId,
        formTitle: template.title,
        clientName,
        clientEmail,
      },
      type: ActivityType.FORM_CREATED,
    }),
  ]);

  if (existingClient && template.isDataSecureInPublicForms) {
    const userInfo = Buffer.from(JSON.stringify({ name: clientName, email: clientEmail })).toString('base64');

    return formatJSONResponse(
      {
        redirectUrl: `/auth/login?userInfo=${userInfo}&returnTo=/forms/${formId}`,
        isDataSecureInPublicForms: true,
      },
      event,
    );
  }
  try {
    return formatJSONResponse(
      {
        form: item,
        template: {
          ...template,
          ...templateJson,
        },
      },
      event,
    );
  } catch (e) {
    console.error('Error while creating template', e);
    return sendError(500, { error: 'Unable to create template' });
  }
};
