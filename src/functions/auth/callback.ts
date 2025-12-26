import axios from 'axios';
import qs from 'qs';
import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { v4 as uuidv4 } from 'uuid';
import { getBaseUrl, getFrontendBaseUrl, redirect, sendError } from '../../../libs/apiGateway';
import { oauth2 } from '../salesforce/auth';
import { saveIntegration as saveSalesforceIntegration } from '../salesforce/dao';
import { saveIntegration } from './dao';
import wealthboxConfig from '../wealthbox/config';
import { getGoogleAuthProvider, getOutlookAuthProvider, getCalendlyAuthProvider } from '../../../libs/utils';
import { STAGE } from '../../../libs/config';
import { exchangeCodeForToken } from '../schwab/oauth';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { integration } = event.pathParameters || {};
  const { code, state = '' } = event.queryStringParameters || {};

  const [firmId, sub, role] = Buffer.from(state, 'base64').toString('utf8').split(':');

  if (!firmId || !sub || !role) {
    return sendError(400, { error: 'state should have firmId, sub and role.' });
  }
  const callbackUrlBase = `${getFrontendBaseUrl(firmId)}/integrations?callback=true&callbackType=${integration}`;
  try {
    if (integration === 'salesforce') {
      const token = await oauth2().requestToken(code!);
      await saveSalesforceIntegration({ firmId, sub, role, token });
    } else if (integration === 'wealthbox') {
      const url = 'https://app.crmworkspace.com/oauth/token';
      const config = wealthboxConfig[STAGE];

      const params = {
        grant_type: 'authorization_code',
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: `${getBaseUrl()}/oauth/callback/wealthbox`,
      };

      if (params.redirect_uri.includes('localhost')) {
        params.redirect_uri = 'https://dev.finpace.app/dev/api/oauth/callback/wealthbox';
      }

      const res = await axios.post(url, qs.stringify(params), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });

      console.log('got response from wealthbox', res.data);

      const { access_token: accessToken, refresh_token: refreshToken, created_at, expires_in } = res.data;
      await saveIntegration({
        firmId,
        sub,
        role,
        accessToken,
        refreshToken,
        integration,
        accessTokenExpiry: (created_at + expires_in) * 1000,
      });
    } else if (integration === 'schwab') {
      const res = await exchangeCodeForToken(code!);

      const { access_token: accessToken, refresh_token: refreshToken, expires_in } = res;

      await saveIntegration({
        firmId,
        sub,
        role,
        accessToken,
        refreshToken,
        integration,
        accessTokenExpiry: Date.now() + expires_in * 1000,
      });
    } else if (integration === 'google') {
      const { access_token: accessToken, refresh_token: refreshToken } = await getGoogleAuthProvider(code, null);

      // subscribe to change events in google calendar
      const subscriptionsEnpoint = 'https://www.googleapis.com/calendar/v3/calendars/primary/events/watch';
      const uuid = uuidv4();
      const subsribeBody = {
        id: uuid, // UUID
        type: 'web_hook',
        address: `${getBaseUrl()}/v2/advisors/${sub}/subcription-callback/google`,
        token: sub,
        params: {
          ttl: '604800',
        },
      };

      const response = await axios.post(subscriptionsEnpoint, JSON.stringify(subsribeBody), {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      const { id: subscriptionId, expiration: subsExpiryTime, resourceId: externalResourceId } = response.data;
      await saveIntegration({
        firmId,
        sub,
        role,
        accessToken,
        refreshToken,
        integration,
        subscriptionId,
        subsExpiryTime,
        externalResourceId,
      });
    } else if (integration === 'outlook') {
      const subscriptionsEnpoint = 'https://graph.microsoft.com/v1.0/subscriptions';
      const { accessToken, refreshToken } = await getOutlookAuthProvider(code, null);
      const subsribeBody = {
        changeType: 'created,updated,deleted',
        notificationUrl: `${getBaseUrl()}/v2/advisors/${sub}/subcription-callback/outlook`,
        resource: '/me/events',
        expirationDateTime: new Date(Date.now() + 10050 * 60 * 1000).toISOString(), // 10050 minutes = 7 days
      };

      try {
        const response = await axios.post(subscriptionsEnpoint, JSON.stringify(subsribeBody), {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
        });
        const { id: subscriptionId, expirationDateTime: subsExpiryTime } = response.data;
        await saveIntegration({
          firmId,
          sub,
          role,
          accessToken,
          refreshToken,
          integration,
          subscriptionId,
          subsExpiryTime,
        });
      } catch (err) {
        console.log('err', err.response.data);
        throw err.response.data;
      }
    } else if (integration === 'calendly') {
      const subscriptionsEnpoint = 'https://api.calendly.com/webhook_subscriptions';
      const { accessToken, refreshToken, organization, user } = await getCalendlyAuthProvider(code, null);
      const subsribeBody = {
        url: `${getBaseUrl()}/v2/advisors/${sub}/subcription-callback/calendly`,
        //url: 'https://6a3e-2401-4900-30c3-8428-b42d-1b4b-1761-6ed5.ngrok-free.app/advisors/9b127c75-b652-40b6-bfb2-c66dd033e07d/subcription-callback/calendly',
        events: ['invitee.created', 'invitee.canceled', 'invitee_no_show.created'],
        organization,
        user,
        scope: 'user',
        signing_key: `${sub}`,
        //signing_key: '9b127c75-b652-40b6-bfb2-c66dd033e07d'
      };

      try {
        const response = await axios.post(subscriptionsEnpoint, JSON.stringify(subsribeBody), {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
        });
        const { uri: subscriptionId } = response.data.resource;
        await saveIntegration({
          firmId,
          sub,
          role,
          accessToken,
          refreshToken,
          integration,
          subscriptionId,
        });
      } catch (err) {
        console.log('err', err.response.data);
        throw err.response.data;
      }
    }

    return redirect(callbackUrlBase);
  } catch (err) {
    console.error(err);
    return sendError(500, { error: err.message });
  }
};
