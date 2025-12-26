import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { AdminDeleteUserCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { CLIENTS_TABLE, USER_POOL_ID } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient();

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const { clientId } = event.pathParameters!;
  const role = reqUser['custom:role'];
  const sub = reqUser['sub'];

  if (role === 'client') {
    return sendError(403, { error: 'operation not allowed.' });
  }

  const firmId = reqUser['custom:firmId'];

  const itemKey = { firmId, id: clientId };

  const params = { TableName: CLIENTS_TABLE as string, Key: itemKey, ReturnValues: 'ALL_OLD' };

  if (role === 'advisor') {
    params['ConditionExpression'] = 'advisorId = :sub';

    params['ExpressionAttributeValues'] = {
      ':sub': sub,
    };
  }

  let deletedClient;

  try {
    // keeping the client in the database for compliance reasons
    deletedClient = await updateItem(
      CLIENTS_TABLE as string,
      itemKey,
      [],
      { isDeleted: true, deletedAt: new Date().toISOString() },
      true,
      params['ConditionExpression'],
    );

    // but still deleting the user from cognito, so that it can be added again
    await cognito.send(new AdminDeleteUserCommand({ UserPoolId: USER_POOL_ID as string, Username: deletedClient.cognitoUsername }));
  } catch (e) {
    console.error('error while deleting client', e);
    if (e.code === 'ConditionalCheckFailedException') {
      return sendError(404, { error: `Requested client does not exists.` });
    }
    return sendError(500, { error: `Unable to delete client: ${e.message}` });
  }

  return formatJSONResponse(deletedClient, event);
};
