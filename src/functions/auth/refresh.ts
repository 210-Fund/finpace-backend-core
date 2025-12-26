import axios from 'axios';
import qs from 'qs';
import { getIntegrations, updateRefreshToken } from './dao';
import wealthboxConfig from '../wealthbox/config';
import { STAGE } from '../../../libs/config';

const config = wealthboxConfig[STAGE];

export const handler = async (): Promise<void> => {
  try {
    const { advisorIntegrations, firmIntegrations }: any = await getIntegrations('wealthbox');
    const allIntegrations = [...advisorIntegrations, ...firmIntegrations];
    console.log('total integrations found:', allIntegrations.length);
    for (const integration of allIntegrations) {
      if (!integration.refreshToken) {
        continue;
      }

      const { data } = await axios
        .post(
          'https://app.crmworkspace.com/oauth/token',
          qs.stringify({
            grant_type: 'refresh_token',
            refresh_token: integration.refreshToken,
            client_id: config.clientId,
            client_secret: config.clientSecret,
          }),
          {
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
            },
          },
        )
        .catch((err) => {
          console.error('error status', err.response?.status);
          return { data: {} };
        });

      console.log('got response from wealthbox', data);
      const { refresh_token: refreshToken, access_token: accessToken } = data;
      if (!refreshToken) {
        continue;
      }

      await updateRefreshToken({
        refreshToken,
        accessToken,
        firmId: integration.firmId,
        advisorId: integration.advisorId,
        integration: integration.id,
        accessTokenExpiry: (data.created_at + data.expires_in) * 1000,
      });
    }
  } catch (err) {
    console.error('Unable to refresh access tokens', err);
  }
};
