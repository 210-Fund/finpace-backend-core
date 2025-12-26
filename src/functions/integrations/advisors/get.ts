import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { getUserInfo } from '../../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { FieldIntegrations } from '../../../models/integrations';
import { ADVISOR_INTEGRATIONS_TABLE } from '../../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const sub = reqUser['sub'];

  const { integrationType, advisorId } = event.pathParameters || {};

  if (sub !== advisorId) {
    return sendError(403, { error: 'advisorId does not match.' });
  }

  if (reqUser['custom:role'] === 'client') {
    return sendError(403, { error: 'operation not allowed for clients.' });
  }

  const TableName = ADVISOR_INTEGRATIONS_TABLE as string;

  if (!integrationType) {
    const params = {
      TableName,
      KeyConditionExpression: 'advisorId = :advisorId',
      ExpressionAttributeValues: {
        ':advisorId': sub,
      },
    };

    const integrations = await ddbDocClient.send(new QueryCommand(params)).then((r) => r.Items || []);
    return formatJSONResponse(integrations, event);
  }

  if (!(integrationType in FieldIntegrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(FieldIntegrations)}` });
  }

  const Key = { advisorId: sub, id: integrationType };

  const res = await ddbDocClient.send(new GetCommand({ TableName, Key }));

  if (!res.Item) {
    return sendError(404, { error: 'integration not found' });
  }

  return formatJSONResponse(res.Item, event);
};
