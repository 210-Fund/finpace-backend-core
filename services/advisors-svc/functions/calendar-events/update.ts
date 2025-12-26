import type { APIGatewayProxyEventPathParameters, APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { ADVISOR_CALENDAR_TABLE } from '../../../../libs/config';
import { updateItem } from '../../../../src/libs/updateDynamoDBItem';
import { CALENDAR_EVENT_TYPES } from '../../libs/utils';
import { sendNotification } from '../../../../libs/pub';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const { advisorId, id } = event.pathParameters as APIGatewayProxyEventPathParameters;

  const eventBody = JSON.parse(event.body as string);

  const itemInfo = {
    ...eventBody,
    id,
    updatedAt: new Date().toISOString(),
  };

  console.log('Updating event', itemInfo);

  try {
    const updatedItem = await updateItem(
      ADVISOR_CALENDAR_TABLE as string,
      {
        advisorId,
        id,
      },
      ['advisorId', 'id', 'firmId', 'createdAt'],
      itemInfo,
      true,
      {
        statement: `attribute_exists(advisorId) and attribute_exists(id)`,
      },
    );

    await sendNotification({
      notificationType: CALENDAR_EVENT_TYPES.EVENT_UPDATED,
      payload: updatedItem as any,
      sourceFunction: context.functionName,
    });

    return formatJSONResponse(updatedItem as any, event);
  } catch (e) {
    console.error('Error while updating event', e);

    if (e.name === 'ConditionalCheckFailedException') {
      return sendError(404, { error: `Requested item does not exists.` });
    }

    return sendError(500, { error: `Error while updating event: ${e.message}` });
  }
};
