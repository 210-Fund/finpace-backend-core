import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FIRMS_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { firmId } = event.pathParameters!;
  const publicAttributes = {
    ProjectionExpression: '#name, id, settings, whiteLabel, customDomainUrl, customDomainTitle',
    ExpressionAttributeNames: { '#name': 'name' },
  };
  const itemParams = {
    TableName: FIRMS_TABLE,
    Key: { id: firmId },
  };
  let item;
  try {
    const publicParams = { ...itemParams, ...publicAttributes };
    const response = await ddbDocClient.send(new GetCommand(publicParams));
    console.log('response', response);
    console.log('publicParams', publicParams);
    if (response['Item']) {
      item = { ...response['Item'], settings: { calendar: response['Item']?.settings?.calendar } };
    }
    if (!item) {
      return sendError(404, { error: 'Firm does not exist' });
    }
  } catch (e) {
    console.error('error while retrieving firm', e);
    return sendError(500, { error: 'Unable to retrieve firm' });
  }
  return formatJSONResponse(item, event);
};
