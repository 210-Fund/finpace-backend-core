import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FIRMS_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const { firmId } = event.pathParameters!;
  const isMember = reqUser['custom:firmId'] === firmId;
  const itemParams = {
    TableName: FIRMS_TABLE as string,
    Key: { id: firmId },
  };
  let item;
  try {
    if (isMember) {
      item = await ddbDocClient.send(new GetCommand(itemParams));
    } else {
      return sendError(403, { error: 'User is not member of this Firm' });
    }
  } catch (e) {
    console.error('error while retrieving firm', e);
    return sendError(500, { error: 'Unable to retrieve firm' });
  }
  return formatJSONResponse(item['Item'], event);
};
