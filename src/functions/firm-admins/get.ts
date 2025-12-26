import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FIRM_ADMINS_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const firmId = reqUser['custom:firmId'];
  const userRole = reqUser['custom:role'];

  if (userRole !== 'firm-admin') {
    return sendError(403, { error: 'Operation allowed only for firm-admins.' });
  }

  const { firmAdminId } = event.pathParameters || {};

  if (!firmAdminId) {
    const params = {
      TableName: FIRM_ADMINS_TABLE,
      KeyConditionExpression: 'firmId = :firmId',
      ExpressionAttributeValues: {
        ':firmId': firmId,
      },
    };

    const users = await ddbDocClient.send(new QueryCommand(params));
    return formatJSONResponse(users.Items || [], event);
  }

  const firmAdmin = await ddbDocClient.send(
    new GetCommand({
      TableName: FIRM_ADMINS_TABLE,
      Key: { firmId, id: firmAdminId },
    }),
  );

  if (!firmAdmin.Item) {
    return sendError(404, { error: 'firm admin not found' });
  }

  return formatJSONResponse(firmAdmin.Item, event);
};
