import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../../libs/utils';
import { updateItemV2 } from '../../../libs/updateDynamoDBItem';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FIRMS_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  if (!reqUser.isSuperAdmin) {
    return sendError(403, { message: 'Forbidden' });
  }

  const { firmId } = event.pathParameters || {};

  const newFirm = JSON.parse(event.body!);

  const itemKey = { id: firmId };
  const disallowedAttributes = ['id'];

  try {
    const updatedFirm = await updateItemV2({
      tableName: FIRMS_TABLE,
      itemKey,
      attributes: disallowedAttributes,
      item: newFirm,
      disallowAttributes: true,
      conditionExpression: { statement: 'attribute_exists(id)' },
    });
    return formatJSONResponse(updatedFirm, event);
  } catch (e) {
    console.error('error while updating firm', e);

    if (e.code === 'ConditionalCheckFailedException') {
      return sendError(404, { error: 'Firm not found' });
    }
    return sendError(500, { error: `Unable to update firm: ${e.message}` });
  }
};
