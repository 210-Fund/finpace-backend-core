import axios from 'axios';
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { getGoogleAuthProvider, refreshAccessToken } from '../../libs/utils';
import { google } from 'googleapis';
import { v4 as uuidv4 } from 'uuid';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { getBaseUrl } from '../../../../libs/apiGateway';
import { updateItem } from '../../../../src/libs/updateDynamoDBItem';
import { ADVISOR_INTEGRATIONS_TABLE } from '../../../../libs/config';

const getAllAdvisorIntegrations = async () => {
  const items: any[] = [];
  let ExclusiveStartKey;

  do {
    const response = await ddbDocClient.send(
      new ScanCommand({
        TableName: ADVISOR_INTEGRATIONS_TABLE as string,
        ExpressionAttributeValues: {
          ':integrationTypes': ['google', 'outlook'],
        },
        FilterExpression: 'contains(:integrationTypes, id)',
        ExclusiveStartKey,
      }),
    );

    ExclusiveStartKey = response.LastEvaluatedKey;

    if (response.Items?.length) {
      items.push(...response.Items);
    }
  } while (ExclusiveStartKey);

  return items;
};

export const handler = async (): Promise<void> => {
  try {
    const integrations = await getAllAdvisorIntegrations();
    console.log('total integrations found:', integrations.length);
    for (const integration of integrations) {
      if (!integration.subscriptionId) {
        continue;
      }
      console.log('processing integration:', integration.id, integration.subscriptionId);
      const notificationAddress = `${getBaseUrl()}/v2/advisors/${integration.advisorId}/subcription-callback/${integration.id}`;
      const { refreshToken, subscriptionId, resourceId, advisorId, id } = integration;
      if (!refreshToken) {
        continue;
      }

      if (id === 'google') {
        const uuid = uuidv4();
        const oauth2Client = await getGoogleAuthProvider(refreshToken);
        const calendar = google.calendar({ version: 'v3', auth: oauth2Client });
        try {
          await calendar.channels.stop({
            requestBody: {
              id: subscriptionId,
              resourceId,
            },
          });
        } catch (err) {
          console.log('error while stopping subscription', err.response?.data);
        }
        try {
          const res = await calendar.events.watch({
            calendarId: 'primary',
            requestBody: {
              id: uuid,
              type: 'web_hook',
              address: notificationAddress,
              params: {
                ttl: '604800', // 7 days in seconds
              },
            },
          });

          console.log('Subscription renewed:', res.data);

          const { id: subscriptionId, expiration: subsExpiryTime, resourceId } = res.data;

          await updateItem(
            ADVISOR_INTEGRATIONS_TABLE as string,
            {
              advisorId,
              id: 'google',
            },
            [],
            { subscriptionId, subsExpiryTime, resourceId },
            true,
            {
              statement: `attribute_exists(advisorId) and attribute_exists(id)`,
            },
          );
        } catch (err) {
          console.log('error while renewing subscription', err.response?.data);
        }
      }

      if (id === 'outlook') {
        const newAccessToken = await refreshAccessToken(refreshToken, integration.advisorId);
        const expirationDateTime = new Date(Date.now() + 10050 * 60 * 1000).toISOString();
        const patchRequestBody = {
          expirationDateTime,
        };
        const patchRequestHeaders = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${newAccessToken}`,
        };
        const patchRequestUrl = `https://graph.microsoft.com/v1.0/subscriptions/${subscriptionId}`;

        const patchResponse = await axios.patch(patchRequestUrl, patchRequestBody, {
          headers: patchRequestHeaders,
        });
        console.log('patchResponse for outlook', patchResponse.data);
      }
    }
  } catch (err) {
    console.error('error ', err.response?.data);
  }
};
