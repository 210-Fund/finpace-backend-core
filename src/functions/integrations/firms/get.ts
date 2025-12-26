import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { getUserInfo } from '../../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { Integrations } from '../../../models/integrations';
import { FIRM_INTEGRATIONS_TABLE } from '../../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const firmId = reqUser['custom:firmId'];
  const role = reqUser['custom:role'];

  const { integrationType, firmId: requestedFirmId } = event.pathParameters || {};

  if (firmId !== requestedFirmId) {
    console.log(firmId, requestedFirmId);
    return sendError(403, { error: 'FirmId does not match.' });
  }

  const TableName = FIRM_INTEGRATIONS_TABLE as string;

  if (!integrationType) {
    const params = {
      TableName,
      KeyConditionExpression: 'firmId = :firmId',
      ExpressionAttributeValues: {
        ':firmId': firmId,
      },
    };
    const integrations = await ddbDocClient.send(new QueryCommand(params)).then((r) => r.Items || []);
    if (role === 'advisor') {
      return formatJSONResponse(
        integrations.map((i) => ({ id: i.id })),
        event,
      );
    }

    return formatJSONResponse(integrations, event);
  }

  if (!(integrationType in Integrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(Integrations)}` });
  }

  const Key = { firmId, id: integrationType };

  const res = await ddbDocClient.send(
    new GetCommand({
      TableName,
      Key,
    }),
  );

  if (!res.Item) {
    return sendError(404, { error: 'integration not found' });
  }

  if (role === 'advisor') {
    return formatJSONResponse({ id: res.Item.id }, event);
  }

  return formatJSONResponse(res.Item, event);
};
