import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const body = JSON.parse(event.body as string);

  console.debug('event from sendgrid', event.body);

  try {
    const promises = body.map((e) => {
      const messageId = e.sg_message_id.split('.')[0];

      return ddbDocClient.send(
        new UpdateCommand({
          TableName: 'email-logs',
          Key: { messageId },
          ReturnValues: 'ALL_NEW',
          UpdateExpression: 'set #events = list_append(if_not_exists(#events, :empty_list), :event)',
          ExpressionAttributeNames: {
            '#events': 'events',
          },
          ExpressionAttributeValues: {
            ':event': [
              {
                event: e.event,
                timestamp: new Date(e.timestamp * 1000).toISOString(),
              },
            ],
            ':empty_list': [],
          },
        }),
      );
    });

    await Promise.all(promises);
    return formatJSONResponse({ message: 'ok' }, event);
  } catch (err) {
    console.error('could not persist sendgrid callback notifications', err);
    return sendError(500, { error: err.message });
  }
};
