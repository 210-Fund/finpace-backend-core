import { GetCommand, QueryCommand, QueryCommandInput } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventPathParameters, APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../libs/utils';
import { ACTIVITY_LOGS_TABLE } from '../../../../libs/config';
import { sendError, formatJSONResponse } from '../../../../libs/apiGateway';
import { ddbDocClient } from '../../../../libs/ddbDocClient';

const getAllActivityLogs = async (advisorId: string, startTime?: string, endTime?: string) => {
  const items: any[] = [];

  let ExclusiveStartKey;
  let cmd: QueryCommandInput;

  do {
    if (startTime && endTime) {
      cmd = {
        TableName: ACTIVITY_LOGS_TABLE,
        IndexName: 'advisorId-id-index',
        KeyConditionExpression: 'advisorId = :s and #id between :startTime and :endTime',
        ExpressionAttributeValues: {
          ':s': advisorId,
          ':startTime': startTime,
          ':endTime': endTime,
        },
        ExpressionAttributeNames: {
          '#id': 'id',
          '#type': 'type',
        },
        ExclusiveStartKey,
        ScanIndexForward: false,
        ProjectionExpression: '#id, #type, description',
      };
    } else {
      const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
      cmd = {
        TableName: ACTIVITY_LOGS_TABLE,
        IndexName: 'advisorId-id-index',
        // just give back the last 30 days of logs, TODO: add pagination
        KeyConditionExpression: 'advisorId = :s and #id > :id',
        ExpressionAttributeValues: {
          ':s': advisorId,
          ':id': `${thirtyDaysAgo}`,
        },
        ExpressionAttributeNames: {
          '#id': 'id',
          '#type': 'type',
        },
        ExclusiveStartKey,
        ScanIndexForward: false,
        ProjectionExpression: '#id, #type, description',
      };
    }
    const response = await ddbDocClient.send(new QueryCommand(cmd));

    ExclusiveStartKey = response.LastEvaluatedKey;

    if (response.Items?.length) {
      items.push(...response.Items);
    }
  } while (ExclusiveStartKey);

  return items;
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const { advisorId, id } = event.pathParameters as APIGatewayProxyEventPathParameters;
  const { startTime, endTime } = event.queryStringParameters || {};

  try {
    if (id) {
      const response = await ddbDocClient.send(
        new GetCommand({
          TableName: ACTIVITY_LOGS_TABLE,
          Key: {
            firmId,
            id,
          },
        }),
      );

      if (!response.Item) {
        return sendError(404, { error: `Activity log not found` });
      }

      return formatJSONResponse(response.Item, event);
    }

    const logs = await getAllActivityLogs(advisorId as string, startTime, endTime);
    return formatJSONResponse(logs, event);
  } catch (err) {
    console.error('Error getting activity logs', err);
    return sendError(500, { error: `Unable to get activity logs: ${err.message}` });
  }
};
