import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { getUserInfo } from '../../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { FieldIntegrations } from '../../../models/integrations';
import { getFields as getRedtailFields } from '../../redtail/getFields';
import { getSalesforceFields } from '../../salesforce/main';
import { getWealthboxFields } from '../../wealthbox/main';
import { FIRM_INTEGRATIONS_TABLE } from '../../../../libs/config';

const processMap = {
  redtail: getRedtailFields,
  schwab: () => Promise.resolve({}),
  laserapp: () => Promise.resolve({}),
  salesforce: getSalesforceFields,
  wealthbox: getWealthboxFields,
  fidelity: () => Promise.resolve({}),
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const firmId = reqUser['custom:firmId'];
  const sub = reqUser['sub'];
  const role = reqUser['custom:role'];

  if (role !== 'firm-admin') {
    return sendError(403, { error: 'operation allowed for firm admins.' });
  }

  const { integrationType, firmId: requestedFirmId } = event.pathParameters || {};

  if (requestedFirmId !== firmId) {
    return sendError(403, { error: 'Can only get assigned firm fields.' });
  }

  if (!integrationType) {
    const res = await ddbDocClient
      .send(
        new QueryCommand({
          TableName: FIRM_INTEGRATIONS_TABLE as string,
          KeyConditionExpression: 'firmId = :firmId',
          ExpressionAttributeValues: {
            ':firmId': firmId,
          },
        }),
      )
      .then((r) => r.Items || []);

    const integrations = res.filter((i) => i.id in FieldIntegrations);

    try {
      const fields = await Promise.all(
        integrations.map((i) => processMap[i.id]({ ...i, firmId, role, sub }).then((r) => ({ fields: r, id: i.id }))),
      );
      return formatJSONResponse(
        fields.reduce((acc, curr) => {
          return { ...acc, [curr.id]: curr.fields };
        }, {}),
        event,
      );
    } catch (err) {
      if (err.code >= 400) {
        return sendError(err.code, { error: err.message, code: err.code });
      }

      throw err;
    }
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

  try {
    const fields = await processMap[integrationType]({ ...res.Item, firmId, role, sub });
    return formatJSONResponse(fields, event);
  } catch (err) {
    if (err.code >= 400) {
      return sendError(err.code, { error: err.message, code: err.code });
    }

    throw err;
  }
};
