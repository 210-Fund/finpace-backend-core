import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { v4 as uuidv4 } from 'uuid';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { generateStrongPassword, getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { sendMessageToEventBridge } from '../../../libs/pub';
import { sendInviteEmail } from '../../libs/sendgrid';
import { DEFAULT_NOTIFICATION_EMAIL_SETTINGS } from '../../constants/notifications';
import {
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  MessageActionType,
} from '@aws-sdk/client-cognito-identity-provider';
import { ADVISORS_TABLE, FIRM_ADMINS_TABLE, USER_POOL_ID } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient();

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const role = reqUser['custom:role'];
  const firmId = reqUser['custom:firmId'];
  const senderName = reqUser['name'];
  const senderEmail = reqUser['email'];

  if (role !== 'firm-admin') {
    return sendError(403, { error: 'only firm-admin can add another firm-admin' });
  }

  const {
    email,
    name = '',
    phoneNumber,
    address,
    country,
    state,
    city,
    zipCode,
    isVerified,
    isAdvisor = true,
    ...rest
  } = JSON.parse(event.body as string);

  if (!email) {
    return sendError(400, { error: 'email is required.' });
  }

  const tempPassword = generateStrongPassword();
  const newUserId = uuidv4();
  const params = {
    UserPoolId: USER_POOL_ID,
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
        Value: 'firm-admin',
      },
    ],
  };

  if (name) {
    params.UserAttributes.push({
      Name: 'name',
      Value: name,
    });

    // const [f, l = ''] = name.split(' ');
    // params.UserAttributes.push({
    //   Name: 'given_name',
    //   Value: f,
    // });

    // if (l) {
    //   params.UserAttributes.push({
    //     Name: 'family_name',
    //     Value: l,
    //   });
    // }
  }

  let newUser;
  try {
    const data = await cognito.send(new AdminCreateUserCommand(params));
    const id = data.User?.Attributes?.filter((att) => att.Name === 'sub')[0].Value;
    newUser = {
      ...rest,
      id,
      email,
      firmId,
      name,
      cognitoUsername: data.User?.Username,
      cognitoIdentityId: '',
      status: 'active',
      phoneNumber,
      address,
      country,
      state,
      city,
      zipCode,
      isAdvisor,
      isVerified: isVerified || false,
      source: 'portal',
      createdAt: new Date().toISOString(),
      settings: {
        emailOn: DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
        suppressEmails: false,
      },
    };

    const shadowAdvisor = {
      ...rest,
      id,
      firmId,
      email,
      name,
      cognitoUsername: '',
      cognitoIdentityId: '',
      status: isAdvisor ? 'active' : 'inactive',
      isFirmAdmin: true,
      isVerified: true,
      createdAt: new Date().toISOString(),
      settings: {
        emailOn: DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
        suppressEmails: false,
      },
    };

    await Promise.all([
      ddbDocClient.send(new PutCommand({ TableName: FIRM_ADMINS_TABLE as string, Item: newUser })),
      cognito.send(
        new AdminSetUserPasswordCommand({
          UserPoolId: USER_POOL_ID as string,
          Username: email,
          Password: tempPassword,
          Permanent: true,
        }),
      ),
      ddbDocClient.send(new PutCommand({ TableName: ADVISORS_TABLE as string, Item: shadowAdvisor })),
      sendInviteEmail({
        name,
        email,
        sender: {
          name: senderName,
          email: senderEmail,
          id: reqUser.sub,
        },
        firmId,
        advisorId: reqUser.sub,
        sourceFunction: context.functionName,
      }),
      sendMessageToEventBridge({
        source: context.functionName,
        detailType: 'create-default-email-templates',
        detail: { firmId, advisorId: id },
      }),
    ]);
  } catch (err) {
    console.error('Error creating a user %o', err);

    if (err.name === 'UsernameExistsException') {
      return sendError(409, { error: `Error creating the new user: ${err.message}` });
    }

    return sendError(500, { error: `Error creating the new user: ${err.message}` });
  }

  return formatJSONResponse(newUser, event);
};
