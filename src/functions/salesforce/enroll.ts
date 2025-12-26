import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { getUserInfo } from '../../../libs/utils';
import { oauth2 } from './auth';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const role = reqUser['custom:role'];
  const firmId = reqUser['custom:firmId'];
  const sub = reqUser['sub'];

  try {
    const authUrl = oauth2().getAuthorizationUrl({
      scope: 'api id web refresh_token',
      state: Buffer.from(`${firmId}:${sub}:${role}`).toString('base64'),
    });

    return formatJSONResponse({ authUrl }, event);
  } catch (err) {
    console.error('could not get auth url', err);
    return sendError(500, { error: err.message });
  }
};
