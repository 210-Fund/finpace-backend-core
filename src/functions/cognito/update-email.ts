import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { AdminGetUserCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FIRM_ADMINS_TABLE, ADVISORS_TABLE, CLIENTS_TABLE, USER_POOL_ID } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient({
  region: 'us-east-1',
});

const roleTableMap = {
  'firm-admin': FIRM_ADMINS_TABLE,
  advisor: ADVISORS_TABLE,
  client: CLIENTS_TABLE,
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const { email } = JSON.parse(event.body!);

  if (!email) {
    return sendError(400, { error: 'email is required' });
  }

  const firmId = reqUser['custom:firmId'];
  const role = reqUser['custom:role'];
  const sub = reqUser['sub'];

  try {
    const user = await ddbDocClient.send(new GetCommand({ TableName: roleTableMap[role], Key: { firmId, id: sub } })).then((i) => i.Item);

    if (!user) {
      return sendError(404, { error: 'requested user does not exists.' });
    }

    const { cognitoUsername, email: existingEmail } = user;

    if (existingEmail === email) {
      return sendError(409, { error: 'Email already updated in system.' });
    }

    const cUser = await cognito.send(new AdminGetUserCommand({ UserPoolId: USER_POOL_ID, Username: cognitoUsername }));
    const cUserEmail = cUser.UserAttributes?.find((at) => at.Name === 'email');
    const cUserEmailIsVerified = cUser.UserAttributes?.find((at) => at.Name === 'email_verified');

    if (cUserEmail?.Value === email && cUserEmailIsVerified?.Value === 'true') {
      await ddbDocClient.send(
        new UpdateCommand({
          TableName: roleTableMap[role],
          Key: { firmId, id: sub },
          ReturnValues: 'ALL_NEW',
          UpdateExpression: `SET #email = :email`,
          ExpressionAttributeNames: {
            '#email': 'email',
          },
          ExpressionAttributeValues: {
            ':email': email,
          },
        }),
      );
      return formatJSONResponse({ email }, event);
    } else {
      return sendError(422, { error: 'new email is not verified with cognito.' });
    }
  } catch (e) {
    console.error('error while updating email', e.name);
    return sendError(500, { error: `Unable to update email: ${e.message}` });
  }
};
