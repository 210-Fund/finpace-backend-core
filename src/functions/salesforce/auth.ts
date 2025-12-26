import jsforce from 'jsforce';
import { getBaseUrl } from '../../../libs/apiGateway';
import config from './config';
import { updateAccessToken } from './dao';
import { STAGE } from '../../../libs/config';

const { clientId, clientSecret } = config[STAGE];

// OAuth2 client information
export const oauth2 = () =>
  new jsforce.OAuth2({
    // Uncomment loginUrl to use specify test.salesforce.com for sandbox testing
    // loginUrl,
    clientId,
    clientSecret,
    redirectUri: `${getBaseUrl()}/oauth/callback/salesforce`,
  });

export const getConnection = async ({ token, role, sub, firmId }) => {
  const conn = new jsforce.Connection({
    ...token,
    oauth2: oauth2(),
  });

  conn.on('refresh', async (accessToken) => {
    console.log('Access token refreshed', accessToken);
    await updateAccessToken({ firmId, role, sub, accessToken });
  });

  return conn;
};
