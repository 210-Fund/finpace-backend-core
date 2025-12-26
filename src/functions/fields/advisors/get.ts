import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { getUserInfo } from '../../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { FieldIntegrations } from '../../../models/integrations';
import { getFields as getRedtailFields } from '../../redtail/getFields';
import { getSalesforceFields } from '../../salesforce/main';
import wealthboxFields from '../../wealthbox/fields.json';
import { ADVISOR_INTEGRATIONS_TABLE } from '../../../../libs/config';

const processMap = {
  redtail: getRedtailFields,
  schwab: () => Promise.resolve({}),
  salesforce: getSalesforceFields,
  wealthbox: () => Promise.resolve(wealthboxFields),
  laserapp: () => Promise.resolve({}),
  fidelity: () => Promise.resolve({}),
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const sub = reqUser['sub'];
  const role = reqUser['custom:role'];

  if (role === 'client') {
    return sendError(403, { error: 'operation allowed for firm admins and advisors.' });
  }

  const { integrationType, advisorId } = event.pathParameters || {};

  if (advisorId !== sub) {
    return sendError(403, { error: 'Can only get assigned advisor fields.' });
  }

  if (!integrationType) {
    const res = await ddbDocClient
      .send(
        new QueryCommand({
          TableName: ADVISOR_INTEGRATIONS_TABLE as string,
          KeyConditionExpression: 'advisorId = :advisorId',
          ExpressionAttributeValues: {
            ':advisorId': sub,
          },
        }),
      )
      .then((r) => r.Items || []);

    try {
      const integrations = res.filter((i) => i.id in FieldIntegrations);
      const fields = await Promise.all(
        integrations.map((i) => processMap[i.id]?.({ ...i, firmId, role, sub }).then((r) => ({ fields: r, id: i.id }))),
      );
      return formatJSONResponse(
        fields.reduce((acc, curr) => {
          return { ...acc, [curr.id]: curr.fields };
        }, {}),
        event,
      );
    } catch (error) {
      console.error('Error processing integrations:', error);
      return sendError(500, { error: 'Error processing integrations' });
    }
  }

  if (!(integrationType in FieldIntegrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(FieldIntegrations)}` });
  }

  const Key = { advisorId: sub, id: integrationType };

  const res = await ddbDocClient.send(new GetCommand({ TableName: ADVISOR_INTEGRATIONS_TABLE as string, Key }));

  if (!res.Item) {
    return sendError(404, { error: 'integration not found' });
  }

  const fields = await processMap[integrationType]({ ...res.Item, firmId, role, sub });

  return formatJSONResponse(fields, event);
};
