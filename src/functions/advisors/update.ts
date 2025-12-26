import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { CognitoIdentityProviderClient, AdminUpdateUserAttributesCommand } from '@aws-sdk/client-cognito-identity-provider';
import { getUserInfo } from '../../../libs/utils';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { ActivityType, logActivity } from './ledger';
import { getDelta } from '../clients/diff';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ADVISORS_TABLE, USER_POOL_ID } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient({
  region: 'us-east-1',
});

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const { advisorId } = event.pathParameters!;

  const updatedAdvisor = JSON.parse(event.body as string);

  const firmId = reqUser['custom:firmId'];
  const role = reqUser['custom:role'];
  const sub = reqUser['sub'];

  if (role === 'client' || (role === 'advisor' && sub !== advisorId)) {
    return sendError(403, { error: 'operation not permitted' });
  }

  const itemKey = { firmId, id: advisorId };

  const oldAdvisor = await ddbDocClient.send(new GetCommand({ TableName: ADVISORS_TABLE as string, Key: itemKey })).then((r) => r.Item);

  if (!oldAdvisor) {
    return sendError(404, { error: `Requested advisor does not exists.` });
  }

  const disallowedAttributes = ['firmId', 'id', 'isFirmAdmin'];

  if (sub !== advisorId) {
    disallowedAttributes.push('settings');
  } else {
    disallowedAttributes.push('email');
  }

  const UserAttributes: any[] = [];

  if (updatedAdvisor.name) {
    UserAttributes.push({
      Name: 'name',
      Value: updatedAdvisor.name,
    });
  }

  if (role === 'firm-admin') {
    // firm-admin trying to update the email for an advisor
    if (updatedAdvisor.email) {
      UserAttributes.push({
        Name: 'email',
        Value: updatedAdvisor.email,
      });

      UserAttributes.push({
        Name: 'email_verified',
        Value: 'true',
      });
    }
  }

  let newAdvisor;

  try {
    newAdvisor = await updateItem(ADVISORS_TABLE as string, itemKey, disallowedAttributes, updatedAdvisor, true);

    if (UserAttributes.length && newAdvisor.cognitoUsername) {
      await cognito.send(
        new AdminUpdateUserAttributesCommand({ UserAttributes, UserPoolId: USER_POOL_ID, Username: newAdvisor.cognitoUsername }),
      );
    }

    await Promise.all([
      logActivity({
        firmId,
        advisorId: newAdvisor.id,
        description: `Advisor updated by ${reqUser['name']}`,
        details: getDelta(newAdvisor, oldAdvisor),
        type: ActivityType.ADVISOR_UPDATED,
      }),
    ]);
  } catch (e) {
    console.error('error while updating advisor', e.name);

    if (e.name === 'ConditionalCheckFailedException') {
      return sendError(404, { error: `Requested advisor does not exists.` });
    }

    return sendError(500, { error: `Unable to update advisor: ${e.message}` });
  }
  return formatJSONResponse(newAdvisor, event);
};
