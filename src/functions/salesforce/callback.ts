import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getFrontendBaseUrl, redirect, sendError } from '../../libs/apiGateway';
import { oauth2 } from './auth';
import { saveIntegration } from './dao';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { code, state = '' } = event.queryStringParameters || {};

  const [firmId, sub, role] = Buffer.from(state, 'base64').toString('utf8').split(':');

  if (!firmId || !sub || !role) {
    return sendError(400, { error: 'state should have firmId, sub and role.' });
  }

  const callbackUrlBase = `${getFrontendBaseUrl(firmId)}/integrations?callback=true&callbackType=Salesforce`;

  try {
    const token = await oauth2().requestToken(code);
    await saveIntegration({ firmId, sub, role, token });
    return redirect(callbackUrlBase);
  } catch (err) {
    console.error(err);
    return sendError(500, { error: err.message });
  }
};
