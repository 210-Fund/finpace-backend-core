import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { v4 as uuidv4 } from 'uuid';
import {
  CognitoIdentityProviderClient,
  AdminSetUserPasswordCommand,
  AdminCreateUserCommand,
  MessageActionType,
} from '@aws-sdk/client-cognito-identity-provider';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';

import { generateStrongPassword, getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
// import { sendInviteEmail } from '../../libs/sendgrid';
import { DEFAULT_NOTIFICATION_EMAIL_SETTINGS } from '../../constants/notifications';
import { postClientCreationEvent, triggerZapier } from '../../../libs/pub';
import { CLIENTS_TABLE, USER_POOL_ID } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient({
  region: 'us-east-1',
});

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const createClient = async ({ email, advisorId, firmId, isProspect, senderName, senderEmail, others }, context) => {
  const name = `${others?.firstName} ${others?.lastName}`;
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
        Value: email,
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
        Value: name,
      },
    ],
  };

  const data = await cognito.send(new AdminCreateUserCommand(params));
  const newUser = {
    ...others,
    id: data.User?.Attributes?.filter((att) => att.Name === 'sub')[0].Value,
    email,
    firmId,
    name,
    cognitoUsername: data.User?.Username,
    cognitoIdentityId: '',
    status: 'active',
    isProspect: isProspect || false,
    isVerified: false,
    advisorId,
    source: 'portal',
    createdAt: new Date().toISOString(),
    settings: {
      emailOn: DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
      suppressEmails: false,
    },
  };

  const promises = [
    ddbDocClient.send(new PutCommand({ TableName: CLIENTS_TABLE as string, Item: newUser })),
    cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: USER_POOL_ID as string,
        Username: email,
        Password: tempPassword,
        Permanent: true,
      }),
    ),
    triggerZapier({
      firmId,
      advisorId,
      type: 'new_client',
      payload: newUser,
    }),
  ];

  // TODO: for now, we are not sending invite email to clients
  // should read from firm settings
  // if (!isProspect) {
  //   promises.push(
  //     sendInviteEmail({
  //       name,
  //       email,
  //       sender: {
  //         name: senderName,
  //         email: senderEmail,
  //       },
  //       firmId,
  //       advisorId,
  //       clientId: newUser.id,
  //     })
  //   );
  // }

  await Promise.all(promises);
  await postClientCreationEvent({
    firmId,
    clientId: newUser.id,
    advisorId,
  });
  console.log('client created successfully', email);
  return newUser;
};

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const role = reqUser['custom:role'];
  const firmId = reqUser['custom:firmId'];
  const senderName = reqUser['name'];
  const senderEmail = reqUser['email'];

  if (role === 'client') {
    return sendError(403, { error: 'Clients can not add a new user' });
  }

  const { email, firstName, lastName, advisorId, isProspect } = JSON.parse(event.body as string);

  if (!email || !firstName || !lastName) {
    return sendError(400, { error: 'email, firstName and lastName are required.' });
  }

  if (role === 'firm-admin' && !advisorId) {
    return sendError(400, { error: 'advisorId is required.' });
  }

  const advisorForClient = role === 'firm-admin' ? advisorId : reqUser.sub;

  let newUser;
  try {
    newUser = await createClient(
      {
        email,
        advisorId: advisorForClient,
        firmId,
        isProspect,
        senderName,
        senderEmail,
        others: {
          firstName,
          lastName,
        },
      },
      context,
    );
  } catch (err) {
    console.error('Error creating a user %o', err);

    if (err.name === 'UsernameExistsException') {
      return sendError(409, { error: `Error creating the new user: ${err.message}` });
    }

    if (err.name === 'InvalidParameterException') {
      return sendError(400, { error: `Error creating the new user: ${err.message}` });
    }

    return sendError(500, { error: `Error creating the new user: ${err.message}` });
  }

  return formatJSONResponse(newUser, event);
};
