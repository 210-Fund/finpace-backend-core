import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { getUserInfo } from '../../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { FORMS_TABLE } from '../../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const isAuthorized = reqUser.isSuperAdmin || reqUser.isFirmAdmin || reqUser.isAdvisor;
  if (!isAuthorized) {
    return sendError(403, { error: 'User is not a not authorized' });
  }

  const isAdvisor = reqUser.isAdvisor;
  const clientId = event.pathParameters?.clientId;
  let itemParams;

  if (isAdvisor) {
    const advisorId = reqUser.sub;
    itemParams = {
      TableName: FORMS_TABLE,
      IndexName: 'advisorId-clientId-index',
      KeyConditionExpression: '#advisorId = :advisorId and #clientId = :clientId',
      ExpressionAttributeNames: { '#advisorId': 'advisorId', '#clientId': 'clientId' },
      ExpressionAttributeValues: { ':advisorId': advisorId, ':clientId': clientId },
    };
  } else {
    itemParams = {
      TableName: FORMS_TABLE,
      IndexName: 'clientId-id-index',
      KeyConditionExpression: '#clientId = :clientId',
      ExpressionAttributeNames: { '#clientId': 'clientId' },
      ExpressionAttributeValues: { ':clientId': clientId },
    };
  }
  let items;
  try {
    const response = await ddbDocClient.send(new QueryCommand(itemParams));
    items = response['Items'];
    if (items[0] && items[0]?.firmId !== reqUser.firmId) {
      return sendError(403, { error: 'User is unauthorized' });
    }
  } catch (e) {
    console.error('Error while retrieving form', e);
    return sendError(500, { error: 'Unable to retrieve form' });
  }
  return formatJSONResponse(items, event);
};
