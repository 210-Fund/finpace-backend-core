/* eslint-disable prefer-const */
import type { PostConfirmationTriggerHandler } from 'aws-lambda';
import Stripe from 'stripe';
import { v4 as uuidv4 } from 'uuid';
import { DeleteCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { AdminUpdateUserAttributesCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { DEFAULT_NOTIFICATION_EMAIL_SETTINGS } from '../../constants/notifications';
import { queryItems } from '../../libs/queryDynamoDBItems';
import { sendSignupNotification } from '../../libs/sendgrid';
import { CreatePolicyCommand, IoTClient } from '@aws-sdk/client-iot';
import { AWS_REGION, STRIPE_TOKEN, STAGE, FIRMS_TABLE, ADVISORS_TABLE, FIRM_ADMINS_TABLE } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient({
  region: AWS_REGION,
});

const iot = new IoTClient({
  region: AWS_REGION,
  endpoint: `https://iot.${AWS_REGION}.amazonaws.com`,
});

const stripe = new Stripe(STRIPE_TOKEN as string, {
  apiVersion: '2023-10-16',
});

const stage = STAGE;

export const handler: PostConfirmationTriggerHandler = async (event, _context) => {
  console.log('event %o', event);
  console.log('context %o', _context);

  let {
    request: {
      userAttributes: { 'custom:role': role, 'custom:firmId': firmId, email, sub, name },
    },
    userName,
    triggerSource,
    userPoolId,
  } = event;

  if (triggerSource !== 'PostConfirmation_ConfirmSignUp') {
    return event;
  }

  if (role !== 'firm-admin') {
    role = 'firm-admin';
  }

  if (!firmId) {
    console.log('firmId not passed, request must be from google, generating uuidv4');
    firmId = uuidv4();

    await cognito.send(
      new AdminUpdateUserAttributesCommand({
        UserAttributes: [
          {
            Name: 'custom:role',
            Value: role,
          },
          {
            Name: 'custom:firmId',
            Value: firmId,
          },
        ],
        UserPoolId: userPoolId,
        Username: email,
      }),
    );
  }

  let stripeCustomerId;
  let enterpriseFirm;

  const stripeCustomers = await stripe.customers.list({
    email: email.toLowerCase(),
    limit: 1,
  });

  if (!stripeCustomers.data?.length) {
    console.log('no stripe account found with this email, creating a new stripe customer');
    const stripeCustomer = await stripe.customers.create({
      email: email.toLowerCase(),
      name: name,
    });
    stripeCustomerId = stripeCustomer.id;
  } else {
    // enterprise customer
    console.info('Stripe User already exists with email', email);
    stripeCustomerId = stripeCustomers.data[0].id;
    const firms = await queryItems({
      tableName: FIRMS_TABLE as string,
      keyCondition: { stripeCustomerId },
      indexName: 'stripeCustomerId-index',
    });

    enterpriseFirm = firms[0];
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

  const endDate = new Date();
  endDate.setDate(endDate.getDate() + 1); // 1 days trial

  const firm = {
    id: firmId,
    name: enterpriseFirm?.name || '',
    stripeCustomerId,
    onHold: true,
    plan: enterpriseFirm?.plan || {
      advisorLimit: 1,
      currentPeriodEnd: endDate.toISOString(),
      planId: 'enterprise',
      priceId: `enterprise__monthly__${stage}`,
      freeTrial: true,
      addOnForms: false,
    },
    createdAt: new Date().toISOString(),
  };

  const firmAdmin = {
    id: sub,
    email,
    firmId,
    name,
    cognitoUsername: userName,
    cognitoIdentityId: '',
    status: 'active',
    source: 'signup',
    isVerified: true,
    isAdvisor: true,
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
    ddbDocClient.send(new PutCommand({ TableName: FIRMS_TABLE as string, Item: firm })),
    ddbDocClient.send(
      new PutCommand({
        TableName: ADVISORS_TABLE as string,
        Item: {
          id: sub,
          firmId,
          email,
          name,
          cognitoUsername: '',
          cognitoIdentityId: '',
          status: 'active',
          isFirmAdmin: true,
          isVerified: true,
          source: 'signup',
          createdAt: new Date().toISOString(),
          settings: {
            emailOn: DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
            suppressEmails: false,
          },
        },
      }),
    ),
    ddbDocClient.send(new PutCommand({ TableName: FIRM_ADMINS_TABLE as string, Item: firmAdmin })),
    sendSignupNotification({ firmEmail: email, firmName: name, env: STAGE }),
  ]);

  if (enterpriseFirm) {
    console.info(`Deleting existing enterprise firm: ${enterpriseFirm.id}`);
    await ddbDocClient.send(new DeleteCommand({ TableName: FIRMS_TABLE as string, Key: { id: enterpriseFirm.id } }));
  }

  // https://github.com/aws-samples/aws-amplify-react-iot-pub-sub-using-lambda/blob/main/amplify/backend/function/amplifyiotlambda/src/app.js

  return event;
};
