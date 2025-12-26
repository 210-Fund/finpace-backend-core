import { GetCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventPathParameters, APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../libs/utils';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { ADVISOR_CALENDAR_TABLE } from '../../../../libs/config';

// TODO: perform query on firmId-start-index, but before that make sure we
// get firmId during callback sync using the advisorId via cognito
// for now we are using scan to get all events for all advisors

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const getAllEventsWithScan = async (advisorIds: string[], firmId: string) => {
  const items: any[] = [];
  let ExclusiveStartKey;

  do {
    const response = await ddbDocClient.send(
      new ScanCommand({
        TableName: ADVISOR_CALENDAR_TABLE,
        IndexName: 'start-index',
        FilterExpression: `advisorId IN (${advisorIds.map((_, i) => `:s${i}`).join(', ')}) AND #status = :status`,
        ExpressionAttributeValues: {
          ...advisorIds.reduce((acc, advisorId, i) => ({ ...acc, [`:s${i}`]: advisorId }), {}),
          ':status': 'active',
        },
        ExpressionAttributeNames: {
          '#status': 'status',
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

  return items;
};

const getAllEvents = async (advisorId: string, firmId: string, additionalAdvisors: string = '') => {
  if (additionalAdvisors) {
    const advisorIds = [advisorId, ...additionalAdvisors.split(',')];
    console.log('Getting events for advisors', advisorIds);
    return getAllEventsWithScan(advisorIds, firmId);
  }

  const items: any[] = [];
  let ExclusiveStartKey;

  do {
    const response = await ddbDocClient.send(
      new QueryCommand({
        TableName: ADVISOR_CALENDAR_TABLE,
        IndexName: 'start-index',
        KeyConditionExpression: 'advisorId = :s',
        ExpressionAttributeValues: {
          ':s': advisorId,
          ':status': 'active',
        },
        ExpressionAttributeNames: {
          '#status': 'status',
        },
        FilterExpression: '#status = :status',
        ExclusiveStartKey,
        ScanIndexForward: false,
      }),
    );

    ExclusiveStartKey = response.LastEvaluatedKey;

    if (response.Items?.length) {
      console.log('Got response from query', response.Items.length);
      items.push(...response.Items);
    }
  } while (ExclusiveStartKey);

  return items;
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const { advisorId, id } = event.pathParameters as APIGatewayProxyEventPathParameters;
  const additionalAdvisors = event.queryStringParameters?.additionalAdvisors;

  try {
    if (id) {
      const response = await ddbDocClient.send(
        new GetCommand({
          TableName: ADVISOR_CALENDAR_TABLE,
          Key: {
            advisorId,
            id,
          },
        }),
      );

      if (!response.Item) {
        return sendError(404, { error: `Event not found` });
      }

      return formatJSONResponse(response.Item, event);
    }

    const events = await getAllEvents(advisorId as string, firmId, additionalAdvisors as string);
    return formatJSONResponse(events, event);
  } catch (err) {
    console.error('Error getting events', err);
    return sendError(500, { error: `Unable to get events: ${err.message}` });
  }
};
