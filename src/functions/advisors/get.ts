import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { QueryCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { ADVISORS_TABLE } from '../../../libs/config';

const getAllAdvisors = async (firmId: string) => {
  let advisors: any[] = [];
  let lastEvaluatedKey;
  do {
    const params = {
      TableName: ADVISORS_TABLE as string,
      KeyConditionExpression: 'firmId = :firmId',
      ExpressionAttributeValues: {
        ':firmId': firmId,
      },
      ExclusiveStartKey: lastEvaluatedKey,
    };
    const users = await ddbDocClient.send(new QueryCommand(params));
    advisors = advisors.concat(users.Items);
    lastEvaluatedKey = users.LastEvaluatedKey;
  } while (lastEvaluatedKey);

  return advisors;
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  console.log('user from cognito %o', reqUser);

  const firmId = reqUser['custom:firmId'];
  const userRole = reqUser['custom:role'];
  const assignedAdvisorId = reqUser['custom:advisorId'];
  const sub = reqUser['sub'];

  const { advisorId } = event.pathParameters || {};

  if (!advisorId) {
    if (['advisor', 'client'].includes(userRole)) {
      return sendError(403, { error: 'Operation allowed only for firm-admins' });
    }

    const advisors = await getAllAdvisors(firmId);
    return formatJSONResponse(advisors, event);
  }

  if ((userRole === 'advisor' && sub !== advisorId) || (userRole === 'client' && assignedAdvisorId !== advisorId)) {
    return sendError(403, { error: 'advisors and clients can only get themselves or assigned advisor respectively.' });
  }

  const advisor = await ddbDocClient.send(new GetCommand({ TableName: ADVISORS_TABLE as string, Key: { firmId, id: advisorId } }));

  if (!advisor.Item) {
    return sendError(404, { error: 'advisor not found' });
  }

  return formatJSONResponse(advisor.Item, event);
};
