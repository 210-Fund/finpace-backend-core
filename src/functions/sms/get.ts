import { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { getUserInfo } from '../../../libs/utils';
import { CLIENTS_TABLE, SMS_LOG_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const { recipientId } = event.pathParameters || {};

  const role = reqUser['custom:role'];
  const firmId = reqUser['custom:firmId'];
  const sub = reqUser['sub'];

  let advId;
  let clntId;

  if (role === 'client') {
    advId = recipientId;
    clntId = sub;
  } else if (role === 'advisor') {
    advId = sub;
    clntId = recipientId;
  } else if (role === 'firm-admin') {
    clntId = recipientId;

    const client = await ddbDocClient.send(
      new GetCommand({
        TableName: CLIENTS_TABLE as string,
        Key: { firmId, id: recipientId },
      }),
    );

    if (!client.Item) {
      return sendError(404, { error: 'client not found' });
    }

    advId = client.Item.advisorId;
  }

  const items: unknown[] = [];
  let ExclusiveStartKey;
  do {
    const response = await ddbDocClient.send(
      new QueryCommand({
        TableName: SMS_LOG_TABLE as string,
        IndexName: 'advisorId-clientId-index',
        KeyConditionExpression: 'advisorId = :aId and clientId = :cId',
        ExpressionAttributeValues: {
          ':aId': advId,
          ':cId': clntId,
        },
        ExclusiveStartKey,
      }),
    );

    ExclusiveStartKey = response.LastEvaluatedKey;

    if (response.Items?.length) {
      console.log('Got response from query', response.Items.length);
      items.push(...response.Items);
    }
  } while (ExclusiveStartKey);

  const res = items.sort((a: any, b: any) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return formatJSONResponse(res as any, event);
};
