import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../../../libs/utils';
import { updateItem } from '../../../libs/updateDynamoDBItem';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { FieldIntegrations, Integrations } from '../../../models/integrations';
import { getUserKey } from '../../redtail/auth';
import { ADVISOR_INTEGRATIONS_TABLE } from '../../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const sub = reqUser['sub'];

  const { integrationType, advisorId } = event.pathParameters || {};

  if (sub !== advisorId) {
    return sendError(403, { error: 'advisorId does not match.' });
  }

  const updatedIntegration = JSON.parse(event.body as string);

  if (!(integrationType in Integrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(Integrations)}` });
  }

  if (reqUser['custom:role'] === 'client') {
    return sendError(403, { error: 'operation not allowed for clients.' });
  }

  const itemKey = { advisorId: sub, id: integrationType };

  const disallowedAttributes = ['advisorId', 'firmId', 'id'];

  if (integrationType === FieldIntegrations.redtail) {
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

  if (integrationType === FieldIntegrations.laserapp) {
    if (!updatedIntegration.username || !updatedIntegration.password || !updatedIntegration.dHost) {
      return sendError(400, { error: `username, password and dHost should be passed.` });
    }
  }

  if (integrationType === FieldIntegrations.schwab && !updatedIntegration.key) {
    return sendError(400, { error: `key should be passed.` });
  }

  if (integrationType === FieldIntegrations.wealthbox && !updatedIntegration.accessToken) {
    return sendError(400, { error: `accessToken should be passed.` });
  }

  if (integrationType === FieldIntegrations.fidelity && !updatedIntegration.fidelityId) {
    return sendError(400, { error: `fidelityId should be passed.` });
  }

  let newIntegration;
  try {
    newIntegration = await updateItem(ADVISOR_INTEGRATIONS_TABLE as string, itemKey, disallowedAttributes, updatedIntegration, true, {
      statement: 'attribute_exists(advisorId) and attribute_exists(id)',
    });
  } catch (e) {
    console.error('error while updating integration', e.name);

    if (e.name === 'ConditionalCheckFailedException') {
      return sendError(404, { error: `Requested integration does not exists.` });
    }

    return sendError(500, { error: `Unable to update integration: ${e.message}` });
  }
  return formatJSONResponse(newIntegration, event);
};
