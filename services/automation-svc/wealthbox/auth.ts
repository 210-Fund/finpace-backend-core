import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import wealthboxConfig from './_config';
import axios from 'axios';
import qs from 'qs';

import { FIRM_INTEGRATIONS_TABLE, ADVISOR_INTEGRATIONS_TABLE, STAGE, ADVISORS_TABLE } from '../../../libs/config';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getFrontendBaseUrl } from '../../../libs/apiGateway';
import { sendNotification } from '../../../libs/pub';

const config = wealthboxConfig[STAGE as string];

export const updateRefreshToken = async ({ refreshToken, accessToken, accessTokenExpiry, firmId, advisorId, integration }) => {
  const Key = advisorId ? { advisorId, id: integration } : { firmId, id: integration };
  const table = advisorId ? ADVISOR_INTEGRATIONS_TABLE : FIRM_INTEGRATIONS_TABLE;

  await ddbDocClient.send(
    new UpdateCommand({
      TableName: table as string,
      Key,
      UpdateExpression: 'set #rt = :rt, #ua = :ua, #at = :at, #ate = :ate',
      ExpressionAttributeNames: {
        '#at': 'accessToken',
        '#rt': 'refreshToken',
        '#ate': 'accessTokenExpiry',
        '#ua': 'updatedAt',
      },
      ExpressionAttributeValues: {
        ':at': accessToken,
        ':rt': refreshToken,
        ':ate': accessTokenExpiry,
        ':ua': new Date().toISOString(),
      },
    }),
  );
};

export const getAccessTokenFromRefreshToken = async (
  { accessToken, refreshToken, accessTokenExpiry },
  firmId: string,
  advisorId: string,
) => {
  if (accessTokenExpiry < Date.now() + 5 * 1000) {
    console.log('access token expired or expiring soon, refreshing token');
  } else {
    console.log('access token is still valid');
    return accessToken;
  }

  try {
    const { data } = await axios.post(
      'https://app.crmworkspace.com/oauth/token',
      qs.stringify({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }),
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      },
    );

    console.log('got response from wealthbox oauth', data);

    await updateRefreshToken({
      refreshToken: data.refresh_token,
      accessToken: data.access_token,
      accessTokenExpiry: (data.created_at + data.expires_in) * 1000,
      firmId,
      advisorId,
      integration: 'wealthbox',
    });

    return data.access_token;
  } catch (error) {
    console.error('error getAccessTokenFromRefreshToken', error.response?.data);
    console.error('error status', error.response?.status);

    // send notification email to advisor to re-authenticate with wealthbox
    const advisor = await ddbDocClient
      .send(
        new GetCommand({
          TableName: ADVISORS_TABLE,
          Key: { firmId, id: advisorId },
        }),
      )
      .then((res) => res.Item);

    if (!advisor) {
      console.error('Advisor not found');
      return {
        data: {},
      };
    }

    const { name, email } = advisor;

    await sendNotification({
      payload: {
        firmId,
        advisorId,
        subject: `Alert: Re-autheticate your Wealthbox account`,
        emailType: 'notification-email',
        sender: {},
        receiver: { name, email },
        metadata: {
          name,
          email,
          firstName: name?.split(' ')?.[0],
          sender: {},
          notificationText:
            'An error occurred while trying to sync data with Wealthbox. Please re-authenticate your Wealthbox account to continue using the integration.',
          buttonText: 'Go to integrations',
          buttonUrl: `${getFrontendBaseUrl(firmId)}/integrations`,
        },
      },
      notificationType: 'Send Email',
      sourceFunction: 'automation-svc:getAccessTokenFromRefreshToken',
    });

    throw new Error(`Wealthbox: Error getting access token from refresh token advisor: ${advisorId} firm: ${firmId}`);
  }
};
