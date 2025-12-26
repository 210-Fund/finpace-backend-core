import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { AdminUpdateUserAttributesCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FIRM_ADMINS_TABLE, ADVISORS_TABLE, USER_POOL_ID } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient({
  region: 'us-east-1',
});

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const { firmAdminId } = event.pathParameters!;

  const updatedFirmAdmin = JSON.parse(event.body as string);

  console.log({ updatedFirmAdmin });

  if (reqUser['custom:role'] !== 'firm-admin') {
    return sendError(403, { error: 'User is not an admin in this Firm' });
  }

  const firmId = reqUser['custom:firmId'];

  const itemKey = { firmId, id: firmAdminId };

  const oldFirmAdmin = await ddbDocClient
    .send(new GetCommand({ TableName: FIRM_ADMINS_TABLE as string, Key: itemKey }))
    .then((i) => i.Item);

  if (!oldFirmAdmin) {
    return sendError(404, { error: 'firm admin not found' });
  }

  const disallowedAttributes = ['firmId', 'id'];

  if (reqUser['sub'] !== firmAdminId) {
    disallowedAttributes.push('settings');
  } else {
    disallowedAttributes.push('email');
  }

  const UserAttributes: any[] = [];

  if (updatedFirmAdmin.name) {
    UserAttributes.push({
      Name: 'name',
      Value: updatedFirmAdmin.name,
    });
  }

  let newFirmAdmin;
  const updatedShadowAdvisor = {
    ...updatedFirmAdmin,
    cognitoUsername: '',
    isFirmAdmin: true,
    isVerified: true,
    updatedAt: new Date().toISOString(),
  };

  if (updatedFirmAdmin.isAdvisor === false) {
    updatedShadowAdvisor.status = 'inactive';
  }

  if (updatedFirmAdmin.isAdvisor === true) {
    updatedShadowAdvisor.status = 'active';
  }

  try {
    [newFirmAdmin] = await Promise.all([
      updateItem(FIRM_ADMINS_TABLE as string, itemKey, disallowedAttributes, updatedFirmAdmin, true),
      updateItem(ADVISORS_TABLE as string, itemKey, disallowedAttributes, updatedShadowAdvisor, true),
    ]);

    if (UserAttributes.length) {
      await cognito.send(
        new AdminUpdateUserAttributesCommand({
          UserAttributes,
          UserPoolId: USER_POOL_ID as string,
          Username: newFirmAdmin.cognitoUsername,
        }),
      );
    }
  } catch (e) {
    console.error('error while updating firm', e.message);

    if (e.name === 'ConditionalCheckFailedException') {
      return sendError(404, { error: `Requested firm admin does not exists.` });
    }

    return sendError(500, { error: `Unable to update firm: ${e.message}` });
  }
  return formatJSONResponse(newFirmAdmin, event);
};
