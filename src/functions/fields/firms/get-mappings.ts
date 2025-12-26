import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { getUserInfo } from '../../../../libs/utils';
import { FieldIntegrations } from '../../../models/integrations';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { FIRM_INTEGRATIONS_TABLE } from '../../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const firmId = reqUser['custom:firmId'];

  if (reqUser['custom:role'] !== 'firm-admin') {
    return sendError(403, { error: 'operation allowed for firm admins.' });
  }

  const { integrationType, firmId: requestedFirmId } = event.pathParameters || {};

  if (requestedFirmId !== firmId) {
    return sendError(403, { error: 'Can only get assigned firm mappings.' });
  }

  if (!integrationType) {
    const params = {
      TableName: FIRM_INTEGRATIONS_TABLE,
      KeyConditionExpression: 'firmId = :firmId',
      ExpressionAttributeValues: {
        ':firmId': firmId,
      },
    };

    const integrations = await ddbDocClient.send(new QueryCommand(params)).then((r) => r.Items || []);
    return formatJSONResponse(
      integrations
        .filter((i) => i.id in FieldIntegrations)
        .reduce((acc, curr) => {
          return { ...acc, [curr.id]: curr.fields || {} };
        }, {}),
      event,
    );
  }

  if (!(integrationType in FieldIntegrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(FieldIntegrations)}` });
  }

  const Key = { firmId, id: integrationType };

  const res = await ddbDocClient.send(
    new GetCommand({
      TableName: FIRM_INTEGRATIONS_TABLE as string,
      Key,
    }),
  );

  if (!res.Item) {
    return sendError(404, { error: 'integration not found' });
  }

  return formatJSONResponse(res.Item.fields || {}, event);
};
