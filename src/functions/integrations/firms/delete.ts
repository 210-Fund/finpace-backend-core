import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { getUserInfo } from '../../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { Integrations } from '../../../models/integrations';
import { FIRM_INTEGRATIONS_TABLE } from '../../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];

  const { integrationType, firmId: requestedFirmId } = event.pathParameters!;

  if (firmId !== requestedFirmId) {
    return sendError(403, { error: 'FirmId does not match.' });
  }

  if (reqUser['custom:role'] !== 'firm-admin') {
    return sendError(403, { error: 'operation not allowed' });
  }

  if (!(integrationType! in Integrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(Integrations)}` });
  }

  const itemKey = { firmId, id: integrationType };

  let deleted;

  const TableName = FIRM_INTEGRATIONS_TABLE as string;
  try {
    deleted = await ddbDocClient
      .send(
        new DeleteCommand({
          TableName,
          Key: itemKey,
          ReturnValues: 'ALL_OLD',
        }),
      )
      .then((res) => res.Attributes);

    if (!deleted) {
      return sendError(404, { error: `integration does not exists` });
    }
  } catch (e) {
    console.error('error while integration', e);
    return sendError(500, { error: `Unable to delete integration: ${e.message}` });
  }

  return formatJSONResponse(deleted, event);
};
