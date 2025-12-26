import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import {
  AdminGetUserCommand,
  AdminUpdateUserAttributesCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbClient } from '../../../libs/ddbClient';
import { getUserInfo } from '../../../libs/utils';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { ActivityType, logActivity } from '../advisors/ledger';
import { getDelta } from './diff';
import { triggerZapier } from '../../../libs/pub';
import { CLIENTS_TABLE, USER_POOL_ID } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient({
  region: 'us-east-1',
});

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const { clientId } = event.pathParameters!;

  const updatedClient = JSON.parse(event.body as string);

  const firmId = reqUser['custom:firmId'];
  const role = reqUser['custom:role'];
  const sub = reqUser['sub'];

  if (role === 'client' && sub !== clientId) {
    return sendError(403, { error: 'can not update other clients' });
  }

  const itemKey = { firmId, id: clientId };

  const disallowedAttributes = ['firmId', 'id', 'cognitoUsername'];

  if (sub === clientId) {
    // client updating self
    disallowedAttributes.push('isProspect');
    disallowedAttributes.push('email');
  }

  const oldClient = await ddbClient.send(new GetCommand({ TableName: CLIENTS_TABLE as string, Key: itemKey })).then((r) => r.Item);

  if (!oldClient) {
    return sendError(404, { error: `Requested client does not exists.` });
  }

  if (role === 'advisor' && oldClient.advisorId !== sub) {
    return sendError(403, { error: 'can not update clients of other advisors' });
  }

  const UserAttributes: any[] = [];

  const name =
    updatedClient.name?.trim() ||
    `${updatedClient.firstName || oldClient.firstName || ''} ${updatedClient.lastName || oldClient.lastName || ''}`.trim();

  if (name && oldClient.name !== name) {
    updatedClient.name = name;
    UserAttributes.push({
      Name: 'name',
      Value: name,
    });
  }

  if (role === 'firm-admin' && updatedClient.advisorId && oldClient.advisorId !== updatedClient.advisorId) {
    UserAttributes.push({
      Name: 'custom:advisorId',
      Value: updatedClient.advisorId,
    });
  }

  if (role !== 'client' && updatedClient.email && oldClient.email !== updatedClient.email) {
    // firm-admin or advisor trying to update the email for client

    try {
      const cUser = await cognito.send(new AdminGetUserCommand({ UserPoolId: USER_POOL_ID as string, Username: updatedClient.email }));
      const cSub = cUser?.UserAttributes?.find((at) => at.Name === 'sub')?.Value;

      if (cSub !== clientId) {
        return sendError(400, { error: `found an existing user with same email - ${cSub}.` });
      }
    } catch (err) {
      if (err.name === 'UserNotFoundException') {
        console.info('User not found in cognito, so we can update the email');
      }
    }

    UserAttributes.push({
      Name: 'email',
      Value: updatedClient.email,
    });

    UserAttributes.push({
      Name: 'email_verified',
      Value: 'true',
    });
  }

  const promises = [
    updateItem(CLIENTS_TABLE as string, itemKey, disallowedAttributes, { ...updatedClient, updatedAt: new Date().toISOString() }, true),
  ];

  if (UserAttributes.length) {
    promises.push(
      cognito.send(
        new AdminUpdateUserAttributesCommand({ UserAttributes, UserPoolId: USER_POOL_ID as string, Username: oldClient.cognitoUsername }),
      ),
    );
  }

  try {
    const [newClient] = await Promise.all(promises);

    await Promise.all([
      // we are piggy backing on zapier trigger to update the client in other systems like crm
      // if integration is found.
      triggerZapier({
        firmId,
        advisorId: newClient.advisorId,
        type: 'update_client',
        payload: newClient,
      }),
      logActivity({
        firmId,
        advisorId: sub,
        description: `Client updated by ${reqUser['name']}`,
        details: {
          clientId,
          clientName: newClient.name,
          clientEmail: newClient.email,
          ...getDelta(newClient, oldClient),
        },
        type: ActivityType.CLIENT_UPDATED,
      }),
    ]);

    return formatJSONResponse(newClient as any, event);
  } catch (e) {
    console.error('error while updating client', e);
    return sendError(500, { error: `Unable to update client: ${e.message}` });
  }
};
