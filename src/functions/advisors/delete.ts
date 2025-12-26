import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { CognitoIdentityProviderClient, AdminDeleteUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { ActivityType, logActivity } from './ledger';
import { ADVISORS_TABLE, USER_POOL_ID } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient({
  region: 'us-east-1',
});

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const { advisorId } = event.pathParameters!;

  if (reqUser['custom:role'] !== 'firm-admin') {
    return sendError(403, { error: 'User is not an admin in this Firm' });
  }

  const firmId = reqUser['custom:firmId'];

  const itemKey = { firmId, id: advisorId };

  let deletedAdvisor;

  try {
    deletedAdvisor = await ddbDocClient.send(
      new DeleteCommand({ TableName: ADVISORS_TABLE as string, Key: itemKey, ReturnValues: 'ALL_OLD' }),
    );

    if (!deletedAdvisor.Attributes) {
      return sendError(404, { error: `advisor does not exists` });
    }

    await Promise.all([
      cognito.send(new AdminDeleteUserCommand({ UserPoolId: USER_POOL_ID as string, Username: deletedAdvisor.Attributes.cognitoUsername })),
      logActivity({
        firmId,
        advisorId: reqUser['sub'],
        description: `Advisor ${deletedAdvisor.Attributes.name || ''} (${deletedAdvisor.Attributes.email}) was deleted by ${
          reqUser['name']
        }`,
        details: { advisorId },
        type: ActivityType.ADVISOR_DELETED,
      }),
    ]);
  } catch (e) {
    console.error('error while deleting advisor', e);
    return sendError(500, { error: `Unable to delete advisor: ${e.message}` });
  }

  return formatJSONResponse(deletedAdvisor.Attributes, event);
};
