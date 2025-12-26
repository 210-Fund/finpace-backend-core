import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FieldIntegrations } from '../../models/integrations';
import { pushToSchwab } from '../schwab/multi-contacts';
import { upsertLaserAppClient } from '../laserapp/anywhere';
import { CLIENTS_TABLE, ADVISOR_INTEGRATIONS_TABLE, FIRM_INTEGRATIONS_TABLE } from '../../../libs/config';

const integrationMap = {
  schwab: pushToSchwab,
  laserapp: upsertLaserAppClient,
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const firmId = reqUser['custom:firmId'];
  const userRole = reqUser['custom:role'];
  const sub = reqUser['sub'];

  const { clientId, integrationType = '' } = event.pathParameters || {};
  // eslint-disable-next-line prefer-const
  let { integrationOwner = '', contactId = '' } = event.queryStringParameters || {};
  const updatedClient = JSON.parse(event.body as string);

  console.log('updated client', updatedClient);

  if (!['firm', 'advisor'].includes(integrationOwner)) {
    return sendError(400, { error: 'integrationOwner (firm or advisor) should be passed in query params.' });
  }

  if (!updatedClient) {
    return sendError(400, { error: 'client should be passed in payload.' });
  }

  if (!(integrationType in FieldIntegrations)) {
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
    integrationOwner = 'advisor';
  }

  const TableName = integrationOwner === 'advisor' ? ADVISOR_INTEGRATIONS_TABLE : FIRM_INTEGRATIONS_TABLE;

  const integration = await ddbDocClient
    .send(
      new GetCommand({
        TableName,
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

  if (integration.status === 'inactive' || integration.blocked) {
    return sendError(401, {
      error: integration.blockedReason || 'integration is not active',
      code: integration.status,
    });
  }

  try {
    const crmIntegrationVal = await integrationMap[integrationType]({
      ...integration,
      integrationOwner,
      client: updatedClient,
      firmId,
      role: userRole,
      sub,
      contactId,
    });

    const { integrationPushedAt = {} } = client.Item;

    await ddbDocClient
      .send(
        new UpdateCommand({
          TableName: CLIENTS_TABLE as string,
          Key: { firmId, id: clientId },
          UpdateExpression: `SET integrationPushedAt = :pa`,
          ReturnValues: 'ALL_NEW',
          ExpressionAttributeValues: {
            ':pa': {
              ...integrationPushedAt,
              [integrationType]: {
                ...integrationPushedAt[integrationType],
                [integrationOwner]: new Date().toISOString(),
              },
            },
          },
        }),
      )
      .then((r) => r.Attributes);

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

    console.error('Error while upserting client', err);
    throw err;
  }
};
