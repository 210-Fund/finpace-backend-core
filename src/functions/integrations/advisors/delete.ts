import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { DeleteCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { getGoogleAuthProvider, getOutlookAuthProvider, getUserInfo, unsubscribeGoogle, unsubscribeOutlook } from '../../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { Integrations } from '../../../models/integrations';
import { ADVISOR_INTEGRATIONS_TABLE } from '../../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const sub = reqUser['sub'];

  const { integrationType, advisorId } = event.pathParameters!;

  if (sub !== advisorId) {
    return sendError(403, { error: 'advisorId does not match.' });
  }

  if (reqUser['custom:role'] === 'client') {
    return sendError(403, { error: 'operation not allowed for clients.' });
  }

  if (!(integrationType! in Integrations)) {
    return sendError(400, { error: `invalid integration type. possible values: ${Object.values(Integrations)}` });
  }

  const itemKey = { advisorId: sub, id: integrationType };

  const TableName = ADVISOR_INTEGRATIONS_TABLE as string;
  try {
    if (integrationType === Integrations.google || integrationType === Integrations.outlook) {
      const result = await ddbDocClient.send(new GetCommand({ TableName, Key: itemKey }));

      if (!result.Item) {
        return sendError(404, { error: `integration does not exists` });
      }

      const { refreshToken, subscriptionId, externalResourceId } = result.Item;

      if (integrationType === Integrations.google) {
        // use this accessToken to unsubscribe from google calendar
        const { access_token: newAccessToken } = await getGoogleAuthProvider(null, refreshToken);
        await unsubscribeGoogle(newAccessToken, subscriptionId, externalResourceId);
      }

      if (integrationType === Integrations.outlook) {
        try {
          const { accessToken } = await getOutlookAuthProvider(null, refreshToken);
          console.log('new access token', accessToken);
          await unsubscribeOutlook(subscriptionId, accessToken);
        } catch (e) {
          console.error('error while unsubscribing outlook', e.message);
        }
      }
    }

    const deleted = await ddbDocClient.send(new DeleteCommand({ TableName, Key: itemKey, ReturnValues: 'ALL_OLD' }));
    return formatJSONResponse(deleted.Attributes!, event);
  } catch (e) {
    console.error('error while integration', e);
    return sendError(500, { error: `Unable to delete integration: ${e.message}` });
  }
};
