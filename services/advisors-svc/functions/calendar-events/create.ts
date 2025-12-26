import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { v4 as uuidv4 } from 'uuid';
import type { APIGatewayProxyEventPathParameters, APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { CALENDAR_EVENT_TYPES, getUserInfo } from '../../libs/utils';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { ADVISOR_CALENDAR_TABLE } from '../../../../libs/config';
import { sendNotification } from '../../../../libs/pub';

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const { advisorId } = event.pathParameters as APIGatewayProxyEventPathParameters;
  const id = uuidv4();
  const eventBody = JSON.parse(event.body as string);

  const itemInfo = {
    ...eventBody,
    id,
    advisorId,
    firmId,
    status: 'active',
    createdAt: new Date().toISOString(),
  };

  try {
    await ddbDocClient.send(
      new PutCommand({
        TableName: ADVISOR_CALENDAR_TABLE,
        Item: itemInfo,
      }),
    );

    await sendNotification({
      notificationType: CALENDAR_EVENT_TYPES.EVENT_CREATED,
      payload: itemInfo,
      sourceFunction: context.functionName,
    });

    return formatJSONResponse(itemInfo, event);
  } catch (e) {
    console.error('Error while creating event', e);
    return sendError(500, { error: `Unable to create event: ${e.message}` });
  }
};
