import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { findClients as findRedtailClients } from '../redtail/contacts/getClientV2';
import { findClients as findWealthboxClients } from '../wealthbox/main';
import { ADVISOR_INTEGRATIONS_TABLE, FIRM_INTEGRATIONS_TABLE } from '../../../libs/config';

const integrationMap = {
  redtail: findRedtailClients,
  // salesforce: getSalesforceClient,
  wealthbox: findWealthboxClients,
};

const allowedIntegrationTypes = ['redtail', 'salesforce', 'wealthbox'];

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const firmId = reqUser['custom:firmId'];
  const userRole = reqUser['custom:role'];
  const sub = reqUser['sub'];

  const { integrationType } = event.pathParameters || {};
  // eslint-disable-next-line prefer-const
  let { integrationOwner = '', email = '' } = event.queryStringParameters || {};

  if (!['firm', 'advisor'].includes(integrationOwner)) {
    return sendError(400, { error: 'integrationOwner (firm or advisor) should be passed in query params.' });
  }

  if (!allowedIntegrationTypes.includes(integrationType as string)) {
    return sendError(400, { error: `invalid integration type. possible values: ${allowedIntegrationTypes}` });
  }

  if (userRole === 'client') {
    return sendError(403, { error: 'Operation allowed only for firm-admins and advisors' });
  }

  if (!email) {
    return sendError(400, { error: 'email should be passed in query params.' });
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
    const users = await integrationMap[integrationType as string]({
      ...integration,
      email,
    });

    return formatJSONResponse(users, event);
  } catch (err) {
    if (err.code >= 400) {
      return sendError(err.code, { error: err.message, code: err.code, contacts: err.contacts });
    }

    throw err;
  }
};
