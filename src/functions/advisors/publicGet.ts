import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { ADVISORS_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { advisorId } = event.pathParameters!;

  const publicAttributes = {
    ProjectionExpression: '#name, email, #id, settings',
    ExpressionAttributeNames: { '#name': 'name', '#id': 'id' },
  };

  const itemParams = {
    IndexName: 'id-index',
    TableName: ADVISORS_TABLE,
    KeyConditionExpression: '#id = :id',
    ExpressionAttributeValues: { ':id': advisorId },
  };

  try {
    const publicParams = { ...itemParams, ...publicAttributes };
    const response = await ddbDocClient.send(new QueryCommand(publicParams));

    if (!response['Items']?.length) {
      return sendError(404, { error: 'Advisor does not exist' });
    }

    return formatJSONResponse({ ...response['Items'][0], settings: { calendar: response['Items'][0]?.settings?.calendar } }, event);
  } catch (e) {
    console.error('error while retrieving advisor', e);
    return sendError(500, { error: 'Unable to retrieve advisor' });
  }
};
