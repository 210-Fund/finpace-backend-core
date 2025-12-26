import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../../libs/utils';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FIRMS_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const { firm } = JSON.parse(event.body!);
  const { firmId } = event.pathParameters || {};
  const isAdmin = reqUser['custom:role'] === 'firm-admin';
  const isMember = reqUser['custom:firmId'] === firmId;
  const itemKey = { id: firmId };
  const disallowedAttributes = ['id', 'stripeCustomerId', 'plan'];

  let updatedFirm;
  try {
    if (isAdmin && isMember) {
      updatedFirm = await updateItem(FIRMS_TABLE, itemKey, disallowedAttributes, firm, true, {
        statement: 'attribute_exists(id)',
      });
    } else {
      return sendError(403, { error: 'User is not an admin in this Firm' });
    }
  } catch (e) {
    console.error('error while updating firm', e);
    return sendError(500, { error: `Unable to update firm: ${e.message}` });
  }
  return formatJSONResponse(updatedFirm, event);
};
