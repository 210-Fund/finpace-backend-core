import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../../../libs/utils';
import { updateItem } from '../../../libs/updateDynamoDBItem';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { FieldIntegrations } from '../../../models/integrations';
import { ADVISOR_INTEGRATIONS_TABLE } from '../../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const role = reqUser['custom:role'];
  const sub = reqUser['sub'];

  const { fields } = JSON.parse(event.body!);

  if (role === 'client') {
    return sendError(403, { error: 'Only firm-admins and advisors can edit their integration mappings.' });
  }

  const { integrationType, advisorId } = event.pathParameters || {};

  if (advisorId !== sub) {
    return sendError(403, { error: 'Can only get assigned advisor fields.' });
  }

  if (!(integrationType in FieldIntegrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(FieldIntegrations)}` });
  }

  if (!fields) {
    return sendError(400, { error: `fields is required.` });
  }

  let newIntegration;
  try {
    newIntegration = await updateItem(ADVISOR_INTEGRATIONS_TABLE as string, { advisorId: sub, id: integrationType }, [], { fields }, true, {
      statement: 'attribute_exists(advisorId) and attribute_exists(id)',
    });
  } catch (e) {
    console.error('error while updating integration', e.name);

    if (e.name === 'ConditionalCheckFailedException') {
      return sendError(404, { error: `Requested integration does not exists.` });
    }

    return sendError(500, { error: `Unable to update integration: ${e.message}` });
  }
  return formatJSONResponse(newIntegration.fields, event);
};
