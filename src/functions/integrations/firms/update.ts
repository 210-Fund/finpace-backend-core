import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../../../libs/utils';
import { updateItem } from '../../../libs/updateDynamoDBItem';
import { formatJSONResponse, getBaseUrl, redirect, sendError } from '../../../../libs/apiGateway';
import defaultDocusignConfig from '../../../docusign/bitsy.default.json';
import { Integrations } from '../../../models/integrations';
import { getUserKey } from '../../redtail/auth';
import { checkAuth } from '../../laserapp';
import { FIRM_INTEGRATIONS_TABLE, STAGE } from '../../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const role = reqUser['custom:role'];
  const firmId = reqUser['custom:firmId'];

  const { integrationType, firmId: requestedFirmId } = event.pathParameters || {};

  if (firmId !== requestedFirmId) {
    return sendError(403, { error: 'FirmId does not match.' });
  }

  const updatedIntegration = JSON.parse(event.body!);

  if (role !== 'firm-admin') {
    return sendError(403, { error: 'Only firm-admins can edit their integration.' });
  }

  if (!(integrationType! in Integrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(Integrations)}` });
  }

  const itemKey = { firmId, id: integrationType };

  const disallowedAttributes = ['firmId', 'id'];

  if (integrationType === Integrations.redtail) {
    if (!updatedIntegration.username || !updatedIntegration.password) {
      return sendError(400, { error: `username and password should be passed.` });
    }

    const userkey = await getUserKey(updatedIntegration.username, updatedIntegration.password);
    if (!userkey) {
      return sendError(400, { error: `username or password invalid.` });
    }
    updatedIntegration['userkey'] = userkey;
    delete updatedIntegration['username'];
    delete updatedIntegration['password'];
  }

  if (integrationType === Integrations.laserapp) {
    if (!updatedIntegration.username || !updatedIntegration.password) {
      return sendError(400, { error: `username, password should be passed.` });
    }

    try {
      await checkAuth(updatedIntegration);
    } catch (err) {
      return sendError(err.code, { error: err.message });
    }
  }

  if (integrationType === Integrations.schwab && !updatedIntegration.key) {
    return sendError(400, { error: `key should be passed.` });
  }

  if (integrationType === Integrations.wealthbox && !updatedIntegration.accessToken) {
    return sendError(400, { error: `accessToken should be passed.` });
  }

  if (integrationType === Integrations.docusign) {
    if (typeof updatedIntegration.useBitsyDocusignAccount === 'undefined') {
      return sendError(400, { error: `useBitsyDocusignAccount should be true or false` });
    }

    if (updatedIntegration.useBitsyDocusignAccount && !updatedIntegration.folderId) {
      return sendError(400, { error: `folderId should be passed.` });
    }
  }

  let newIntegration;
  try {
    newIntegration = await updateItem(FIRM_INTEGRATIONS_TABLE as string, itemKey, disallowedAttributes, updatedIntegration, true, {
      statement: 'attribute_exists(firmId) and attribute_exists(id)',
      values: {},
    });
  } catch (e) {
    console.error('error while updating integration', e.name);

    if (e.name === 'ConditionalCheckFailedException') {
      return sendError(404, { error: `Requested integration does not exists.` });
    }

    return sendError(500, { error: `Unable to update integration: ${e.message}` });
  }

  if (integrationType === Integrations.docusign && !updatedIntegration.useBitsyDocusignAccount) {
    const consent_scopes = 'signature impersonation';
    const { authServer } = defaultDocusignConfig[STAGE as string];
    const { clientId } = updatedIntegration;
    const baseUrl = getBaseUrl();
    return redirect(
      `https://${authServer}/oauth/auth?response_type=code&scope=${consent_scopes}&client_id=${clientId}&redirect_uri=${baseUrl}?callback=true&integrationType=${integrationType}`,
    );
  }
  return formatJSONResponse(newIntegration, event);
};
