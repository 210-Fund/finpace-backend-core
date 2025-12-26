import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { queryItems } from '../../libs/queryDynamoDBItems';

import { NOTIFICATIONS_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const notificationId = event.pathParameters?.notificationId;
  const read = event.queryStringParameters?.read;

  const sub = reqUser['sub'];

  const itemParams = {
    tableName: NOTIFICATIONS_TABLE,
    keyCondition: { sub },
    filters: {},
  };

  if (notificationId) {
    itemParams.keyCondition['id'] = notificationId;
  } else {
    itemParams['limit'] = 200;
  }

  if (read === 'true') {
    itemParams.filters['read'] = true;
  }

  let items;
  try {
    const response = await queryItems(itemParams);
    if (notificationId) {
      items = response[0];
      if (!items) {
        return sendError(404, { error: 'Notification does not exist' });
      }
    } else {
      items = response;
    }
  } catch (e) {
    console.error('Error while retrieving notifications', e);
    return sendError(500, { error: 'Unable to retrieve notifications' });
  }
  return formatJSONResponse(items, event);
};
