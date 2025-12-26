import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import {
  CognitoIdentityProviderClient,
  AdminSetUserPasswordCommand,
  AdminCreateUserCommand,
  MessageActionType,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { v4 as uuidv4 } from 'uuid';
import { generateStrongPassword, getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { sendMessageToEventBridge } from '../../../libs/pub';
import { sendInviteEmail } from '../../libs/sendgrid';
import { DEFAULT_NOTIFICATION_EMAIL_SETTINGS } from '../../constants/notifications';
import { ActivityType, logActivity } from './ledger';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { FIRMS_TABLE, ADVISORS_TABLE, USER_POOL_ID } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient({
  region: 'us-east-1',
});

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const role = reqUser['custom:role'];
  const firmId = reqUser['custom:firmId'];
  const senderName = reqUser['name'];
  const senderEmail = reqUser['email'];
  const sub = reqUser['sub'];

  if (role !== 'firm-admin') {
    return sendError(403, { error: 'Operation only allowed for firm-admins' });
  }

  const { email, name, crd, phoneNumber, address, country, status, state, city, zipCode, isVerified, ...rest } = JSON.parse(
    event.body as string,
  );

  if (!email) {
    return sendError(400, { error: 'email is required.' });
  }

  const [firm, advisors] = await Promise.all([
    ddbDocClient.send(new GetCommand({ TableName: FIRMS_TABLE as string, Key: { id: firmId } })).then((res) => res.Item),
    ddbDocClient
      .send(
        new QueryCommand({
          TableName: ADVISORS_TABLE as string,
          KeyConditionExpression: 'firmId = :firmId',
          FilterExpression: `#status = :s or cognitoUsername <> :cu`, // don't count shadowAdvisors
          ExpressionAttributeValues: {
            ':firmId': firmId,
            ':cu': '',
            ':s': 'active',
          },
          ProjectionExpression: '#id',
          ExpressionAttributeNames: { '#id': 'id', '#status': 'status' },
        }),
      )
      .then((res) => res.Items || []),
  ]);

  if (!firm) {
    return sendError(404, { error: 'firm not found.' });
  }

  if (firm.plan?.advisorLimit <= advisors.length) {
    console.info(`Total advisors for firm: ${firmId} = ${advisors?.length}`);
    console.error(`Firm: ${firmId} reached the limit of advisors: ${firm.plan?.advisorLimit}`);
    // TODO: maybe send an email to our sales team so they can reach out to customers and upgrade them?
    return sendError(403, { error: 'Plan limit reached, please contact Finapce to upgrade your subscription.' });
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
        Value: 'advisor',
      },
    ],
  };

  if (name) {
    params.UserAttributes.push({
      Name: 'name',
      Value: name,
    });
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
      crd,
      cognitoUsername: data.User?.Username,
      cognitoIdentityId: '',
      status: status || 'active',
      phoneNumber,
      address,
      country,
      state,
      city,
      zipCode,
      isVerified: isVerified || false,
      source: 'portal',
      createdAt: new Date().toISOString(),
      settings: {
        emailOn: DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
        suppressEmails: false,
      },
    };

    await Promise.all([
      ddbDocClient.send(new PutCommand({ TableName: ADVISORS_TABLE as string, Item: newUser })),
      cognito.send(
        new AdminSetUserPasswordCommand({
          UserPoolId: USER_POOL_ID as string,
          Username: email,
          Password: tempPassword,
          Permanent: true,
        }),
      ),
      sendInviteEmail({
        name,
        email,
        sender: {
          name: senderName,
          email: senderEmail,
          id: sub,
        },
        firmId,
        advisorId: sub,
        sourceFunction: context.functionName,
        userType: 'advisor',
      }),
      logActivity({
        firmId,
        advisorId: reqUser['sub'],
        description: `Advisor ${name} created by ${senderName}`,
        details: { advisorId: id, advisorName: name, advisorEmail: email },
        type: ActivityType.ADVISOR_CREATED,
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

    if (err.name === 'InvalidParameterException') {
      return sendError(400, { error: `Error creating the new user: ${err.message}` });
    }

    return sendError(500, { error: `Error creating the new user: ${err.message}` });
  }

  return formatJSONResponse(newUser, event);
};
