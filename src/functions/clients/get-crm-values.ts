import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FieldIntegrations } from '../../models/integrations';
import getSchwabClient from '../schwab/client-inquiry';
import { getForms } from '../laserapp/forms';
import { CLIENTS_TABLE, ADVISOR_INTEGRATIONS_TABLE, FIRM_INTEGRATIONS_TABLE } from '../../../libs/config';

const integrationMap = {
  schwab: getSchwabClient,
  laserapp: getForms,
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const firmId = reqUser['custom:firmId'];
  const userRole = reqUser['custom:role'];
  const sub = reqUser['sub'];

  const { clientId, integrationType } = event.pathParameters || {};
  // eslint-disable-next-line prefer-const
  let { integrationOwner = '', contactId = '' } = event.queryStringParameters || {};

  if (!['firm', 'advisor'].includes(integrationOwner)) {
    return sendError(400, { error: 'integrationOwner (firm or advisor) should be passed in query params.' });
  }

  if (!((integrationType as string) in FieldIntegrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(FieldIntegrations)}` });
  }

  if (userRole === 'client') {
    return sendError(403, { error: 'Operation allowed only for firm-admins and advisors' });
  }

  const client = await ddbDocClient.send(new GetCommand({ TableName: CLIENTS_TABLE as string, Key: { firmId, id: clientId } }));

  if (!client.Item) {
    return sendError(404, { error: 'client not found' });
  }

  if (integrationType === FieldIntegrations.laserapp) {
    integrationOwner = 'firm';
  }

  const TableName = integrationOwner === 'advisor' ? ADVISOR_INTEGRATIONS_TABLE : FIRM_INTEGRATIONS_TABLE;

  const integration = await ddbDocClient
    .send(
      new GetCommand({
        TableName: TableName as string,
        Key: {
          id: integrationType,
          [integrationOwner === 'advisor' ? 'advisorId' : 'firmId']: integrationOwner === 'advisor' ? sub : firmId,
        },
      }),
    )
    .then((r) => r.Item);

  if (!integration) {
    return sendError(404, { error: 'integration not found' });
  }

  try {
    const crmIntegrationVal = await integrationMap[integrationType!]({
      ...integration,
      ...client.Item,
      role: userRole,
      firmId,
      sub,
      contactId,
    });

    return formatJSONResponse(crmIntegrationVal, event);
  } catch (err) {
    if (err.code === 'no-mapped-fields') {
      return sendError(400, {
        error: err.message,
        code: err.code,
        instructions: `Please map some fields for this service in the CRM Field Mapper.`,
      });
    }

    if (err.code >= 400) {
      return sendError(err.code, { error: err.message, code: err.code, contacts: err.contacts });
    }

    throw err;
  }
};
