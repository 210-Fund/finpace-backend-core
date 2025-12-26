import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { getUserInfo, isNewIntegrationAllowed } from '../../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { FieldIntegrations } from '../../../models/integrations';
import { getUserKey } from '../../redtail/auth';
import { defaultFieldMappings } from '../utils';
import { ADVISOR_INTEGRATIONS_TABLE, FIRMS_TABLE } from '../../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const sub = reqUser['sub'];

  const { advisorId } = event.pathParameters!;

  if (sub !== advisorId) {
    return sendError(403, { error: 'advisorId does not match.' });
  }

  if (reqUser['custom:role'] === 'client') {
    return sendError(403, { error: 'operation not allowed for clients.' });
  }

  const { integrationType, ...integration } = JSON.parse(event.body as string);

  if (!(integrationType in FieldIntegrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(FieldIntegrations)}` });
  }

  if (integrationType === FieldIntegrations.schwab && !integration.key) {
    return sendError(400, { error: `key should be passed.` });
  }

  if (integrationType === FieldIntegrations.wealthbox && !integration.accessToken) {
    return sendError(400, { error: `accessToken should be passed.` });
  }

  if (integrationType === FieldIntegrations.fidelity && !integration.fidelityId) {
    return sendError(400, { error: `fidelityId should be passed.` });
  }

  const itemInfo = {
    firmId,
    advisorId: sub,
    id: integrationType,
  };

  if (integrationType === FieldIntegrations.laserapp) {
    if (!integration.username || !integration.password || !integration.dHost) {
      return sendError(400, { error: `username, password and dHost should be passed.` });
    }
  }

  if (integrationType === FieldIntegrations.redtail) {
    if (!integration.username || !integration.password) {
      return sendError(400, { error: `username and password should be passed.` });
    }

    const userkey = await getUserKey(integration.username, integration.password);
    if (!userkey) {
      return sendError(400, { error: `username or password invalid.` });
    }
    itemInfo['userkey'] = userkey;
    itemInfo['username'] = undefined;
    itemInfo['password'] = undefined;
  }

  const defaults = defaultFieldMappings[integrationType];
  if (defaults) {
    itemInfo['fields'] = defaults;
  }

  const [firm, advisorIntegrations] = await Promise.all([
    ddbDocClient
      .send(
        new GetCommand({
          TableName: FIRMS_TABLE as string,
          Key: { id: firmId },
        }),
      )
      .then((res) => res.Item),
    ddbDocClient
      .send(
        new QueryCommand({
          TableName: ADVISOR_INTEGRATIONS_TABLE as string,
          KeyConditionExpression: 'advisorId = :advisorId',
          ExpressionAttributeValues: {
            ':advisorId': sub,
          },
          ProjectionExpression: '#id',
          ExpressionAttributeNames: { '#id': 'id' },
        }),
      )
      .then((res) => res.Items || []),
  ]);

  if (!firm) {
    return sendError(404, { error: 'firm not found.' });
  }

  if (!isNewIntegrationAllowed(firm.plan?.planId, advisorIntegrations.length)) {
    return sendError(403, { error: 'Plan limit reached, please contact Finpace to upgrade your subscription.' });
  }

  const itemParams = {
    TableName: ADVISOR_INTEGRATIONS_TABLE as string,
    Item: { ...integration, ...itemInfo },
    ConditionExpression: 'attribute_not_exists(id)',
  };

  try {
    await ddbDocClient.send(new PutCommand(itemParams));
  } catch (err) {
    console.error('Error creating a new integration', err);
    if (err.name === 'ConditionalCheckFailedException') {
      return sendError(409, { error: `Integration already exists.` });
    }
    return sendError(500, { error: `Error creating the new integration: ${err.message}` });
  }

  return formatJSONResponse(itemParams.Item, event);
};
