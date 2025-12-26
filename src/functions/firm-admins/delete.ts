import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { AdminDeleteUserCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FIRM_ADMINS_TABLE, ADVISORS_TABLE, USER_POOL_ID } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient({
  region: 'us-east-1',
});

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const { firmAdminId } = event.pathParameters || {};

  if (reqUser['custom:role'] !== 'firm-admin') {
    return sendError(403, { error: 'User is not an admin in this Firm' });
  }

  if (reqUser['sub'] === firmAdminId) {
    return sendError(409, { error: 'can not delete self.' });
  }

  const firmId = reqUser['custom:firmId'];

  const itemKey = { firmId, id: firmAdminId };

  let deletedFirmAdmin;

  try {
    deletedFirmAdmin = await ddbDocClient
      .send(
        new DeleteCommand({
          TableName: FIRM_ADMINS_TABLE as string,
          Key: itemKey,
          ReturnValues: 'ALL_OLD',
        }),
      )
      .then((res) => res.Attributes);

    if (!deletedFirmAdmin) {
      return sendError(404, { error: `firm admin does not exists` });
    }

    await Promise.all([
      ddbDocClient
        .send(
          new DeleteCommand({
            TableName: ADVISORS_TABLE as string,
            Key: itemKey,
          }),
        )
        .catch((e) => {
          console.error('error while deleting advisor in the firm-admin delete call', e);
        }),
      cognito
        .send(
          new AdminDeleteUserCommand({
            UserPoolId: USER_POOL_ID as string,
            Username: deletedFirmAdmin.cognitoUsername,
          }),
        )
        .catch((e) => {
          console.error('error while deleting user in cognito', e);
        }),
    ]);
  } catch (e) {
    console.error('error while deleting firm', e);
    return sendError(500, { error: `Unable to delete firm: ${e.message}` });
  }

  return formatJSONResponse(deletedFirmAdmin, event);
};
