import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import Stripe from 'stripe';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { v4 as uuidv4 } from 'uuid';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { generateStrongPassword, getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { DEFAULT_NOTIFICATION_EMAIL_SETTINGS } from '../../../libs/constants';

import {
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  MessageActionType,
} from '@aws-sdk/client-cognito-identity-provider';
import { CreatePolicyCommand, IoTClient } from '@aws-sdk/client-iot';
import { sendMessageToEventBridge } from '../../../libs/pub';
import { AWS_REGION, STAGE, STRIPE_TOKEN, FIRMS_TABLE, FIRM_ADMINS_TABLE, ADVISORS_TABLE, USER_POOL_ID } from '../../../libs/config';
import { sendInviteEmail } from '../../../src/libs/sendgrid';

const iot = new IoTClient({
  region: AWS_REGION,
  endpoint: `https://iot.${AWS_REGION}.amazonaws.com`,
});

const stripe = new Stripe(STRIPE_TOKEN as string, {
  apiVersion: '2023-10-16',
});

const cognito = new CognitoIdentityProviderClient();

const stage = STAGE;

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  if (!reqUser.isSuperAdmin) {
    return sendError(403, { message: 'Forbidden' });
  }

  const { email, id: rawFirmId, name, plan, adminName, ...rest } = JSON.parse(event.body as string);

  if (!email || !rawFirmId || !adminName || !name) {
    return sendError(400, { error: 'Missing required fields: email, firmId, name, adminName' });
  }

  const firmId = rawFirmId.toLowerCase();

  const tempPassword = generateStrongPassword();
  const newUserId = uuidv4();
  const params = {
    UserPoolId: USER_POOL_ID as string,
    Username: newUserId,
    TemporaryPassword: tempPassword,
    MessageAction: MessageActionType.SUPPRESS, // send via send grid
    UserAttributes: [
      {
        Name: 'email',
        Value: email,
      },
      {
        Name: 'name',
        Value: adminName,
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
        Value: 'firm-admin',
      },
    ],
  };

  let sub;
  let userName;

  try {
    const data = await cognito.send(new AdminCreateUserCommand(params));
    sub = data.User?.Attributes?.filter((att) => att.Name === 'sub')[0].Value;
    userName = data.User?.Username;
  } catch (err) {
    console.error('Error creating a user %o', err);

    if (err.name === 'UsernameExistsException') {
      return sendError(409, { error: `Error creating the new user: ${err.message}` });
    }

    return sendError(500, { error: `Error creating the new user: ${err.message}` });
  }

  let stripeCustomerId;

  const stripeCustomers = await stripe.customers.list({
    email: email.toLowerCase(),
    limit: 1,
  });

  if (!stripeCustomers.data?.length) {
    console.log('no stripe account found with this email, creating a new stripe customer');
    const stripeCustomer = await stripe.customers.create({
      email: email.toLowerCase(),
    });
    stripeCustomerId = stripeCustomer.id;
  } else {
    // enterprise customer
    console.info('Stripe User already exists with email', email);
    stripeCustomerId = stripeCustomers.data[0].id;
  }

  const firmAdminsPolicy = {
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Action: 'iot:Subscribe',
        Resource: `arn:aws:iot:${AWS_REGION}:594949483904:notificationType/${stage}/${firmId}/*`,
      },
    ],
  };

  const firmAdminsPolicyName = `${stage}-${firmId}-firmAdmins`;

  const firmAdminsPolicyDoc = JSON.stringify(firmAdminsPolicy);

  const firmAdvisorsPolicy = {
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Action: 'iot:Subscribe',
        Resource: `arn:aws:iot:${AWS_REGION}:594949483904:notificationType/${stage}/${firmId}/advisors/*`,
      },
    ],
  };

  const firmAdvisorsPolicyName = `${stage}-${firmId}-firmAdvisors`;

  const firmAdvisorsPolicyDoc = JSON.stringify(firmAdvisorsPolicy);

  console.log(`Creating policies: ${firmAdminsPolicyName} and ${firmAdvisorsPolicyName}`);

  const firm = {
    ...rest,
    id: firmId,
    name,
    email,
    stripeCustomerId,
    firmAdminId: sub,
    adminName,
    plan: plan || {},
    clientFields: {
      fields: {},
      groups: [
        {
          name: 'Personal',
          hideFromClient: false,
          isNonEditable: true,
          isHidden: false,
          fields: [],
        },
        {
          name: 'Address',
          hideFromClient: false,
          isNonEditable: true,
          isHidden: false,
          fields: [],
        },
        {
          name: 'Dependents',
          hideFromClient: false,
          isNonEditable: true,
          fields: [],
          isHidden: false,
        },
        {
          name: 'Beneficiaries',
          hideFromClient: false,
          isNonEditable: true,
          fields: [],
          isHidden: false,
        },
        {
          name: 'IDs',
          hideFromClient: false,
          isNonEditable: true,
          fields: [],
          isHidden: false,
        },
        {
          name: 'Employment',
          isNonEditable: true,
          hideFromClient: false,
          fields: [],
          isHidden: false,
        },
        {
          name: 'Team',
          isNonEditable: true,
          hideFromClient: false,
          fields: [],
          isHidden: false,
        },
        {
          name: 'Financials',
          isNonEditable: true,
          hideFromClient: false,
          isHidden: false,
          fields: [],
        },
        {
          name: 'Suitability',
          isNonEditable: true,
          hideFromClient: false,
          isHidden: false,
          fields: [],
        },
        {
          name: 'Social Links',
          isNonEditable: true,
          hideFromClient: false,
          isHidden: false,
          fields: [],
        },
        {
          name: 'Others',
          fields: [],
          isNonEditable: true,
          hideFromClient: false,
          isHidden: false,
        },
      ],
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const firmAdmin = {
    id: sub,
    email,
    firmId,
    name: adminName,
    cognitoUsername: userName,
    cognitoIdentityId: '',
    status: 'active',
    source: 'admin-portal',
    isAdvisor: true,
    isVerified: true,
    stripeBillingManager: true,
    createdAt: new Date().toISOString(),
    settings: {
      emailOn: DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
      suppressEmails: false,
    },
  };

  await Promise.allSettled([
    iot.send(new CreatePolicyCommand({ policyName: firmAdminsPolicyName, policyDocument: firmAdminsPolicyDoc })),
    iot.send(new CreatePolicyCommand({ policyName: firmAdvisorsPolicyName, policyDocument: firmAdvisorsPolicyDoc })),
    cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: USER_POOL_ID as string,
        Username: email,
        Password: tempPassword,
        Permanent: true,
      }),
    ),
    ddbDocClient.send(new PutCommand({ TableName: FIRMS_TABLE as string, Item: firm })),
    ddbDocClient.send(
      new PutCommand({
        TableName: ADVISORS_TABLE as string,
        Item: {
          id: sub,
          firmId,
          email,
          name: adminName,
          cognitoUsername: '',
          cognitoIdentityId: '',
          status: 'active',
          isFirmAdmin: true,
          isVerified: true,
          source: 'admin-portal',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          settings: {
            emailOn: DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
            suppressEmails: false,
          },
        },
      }),
    ),
    ddbDocClient.send(new PutCommand({ TableName: FIRM_ADMINS_TABLE as string, Item: firmAdmin })),
    sendMessageToEventBridge({
      source: context.functionName,
      detailType: 'create-default-email-templates',
      detail: { firmId, advisorId: sub },
    }),
    sendInviteEmail({
      name,
      email,
      sender: {
        id: reqUser.sub,
      },
      firmId,
      advisorId: reqUser.sub,
      sourceFunction: context.functionName,
      userType: 'firm-admin',
    }),
  ]);

  return formatJSONResponse(firm, event);
};
