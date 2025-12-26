import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { getUserInfo } from '../../../../libs/utils';
import { formatJSONResponse, getBaseUrl, redirect, sendError } from '../../../../libs/apiGateway';
import { Integrations } from '../../../models/integrations';
import defaultDocusignConfig from '../../../docusign/bitsy.default.json';
import { getUserKey } from '../../redtail/auth';
import { checkAuth } from '../../laserapp';
import { defaultFieldMappings } from '../utils';
import { FIRMS_TABLE, FIRM_INTEGRATIONS_TABLE, STAGE } from '../../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const role = reqUser['custom:role'];
  const firmId = reqUser['custom:firmId'];

  const { firmId: requestedFirmId } = event.pathParameters!;

  if (firmId !== requestedFirmId) {
    return sendError(403, { error: 'FirmId does not match.' });
  }

  if (role !== 'firm-admin') {
    return sendError(403, { error: 'only firm-admins can add integrations' });
  }

  const { integrationType, ...integration } = JSON.parse(event.body as string);

  if (!(integrationType in Integrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(Integrations)}` });
  }

  if (integrationType === Integrations.docusign) {
    if (typeof integration.useBitsyDocusignAccount === 'undefined') {
      return sendError(400, { error: `useBitsyDocusignAccount should be true or false` });
    }

    if (integration.useBitsyDocusignAccount && !integration.folderId) {
      return sendError(400, { error: `folderId should be passed.` });
    }
  }

  if (integrationType === Integrations.schwab && !integration.key) {
    return sendError(400, { error: `key should be passed.` });
  }

  if (integrationType === Integrations.wealthbox && !integration.accessToken) {
    return sendError(400, { error: `accessToken should be passed.` });
  }

  const itemInfo = {
    firmId: firmId,
    id: integrationType,
  };

  if (integrationType === Integrations.laserapp) {
    if (!integration.username || !integration.password) {
      return sendError(400, { error: `username, password should be passed.` });
    }

    try {
      await checkAuth(integration);
    } catch (err) {
      return sendError(err.code, { error: err.message });
    }
  }

  if (integrationType === Integrations.redtail) {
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

  const [firm] = await Promise.all([
    ddbDocClient
      .send(
        new GetCommand({
          TableName: FIRMS_TABLE as string,
          Key: { id: firmId },
        }),
      )
      .then((res) => res.Item),
  ]);

  if (!firm) {
    return sendError(404, { error: 'firm not found.' });
  }

  const itemParams = {
    TableName: FIRM_INTEGRATIONS_TABLE as string,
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

  if (integrationType === Integrations.docusign && !integration.useBitsyDocusignAccount) {
    const consent_scopes = 'signature impersonation';
    const { authServer } = defaultDocusignConfig[STAGE as string];
    const { clientId } = integration;
    const baseUrl = getBaseUrl();
    return redirect(
      `https://${authServer}/oauth/auth?response_type=code&scope=${consent_scopes}&client_id=${clientId}&redirect_uri=${baseUrl}?callback=true&integrationType=${integrationType}`,
    );
  }

  return formatJSONResponse(itemParams.Item, event);
};
