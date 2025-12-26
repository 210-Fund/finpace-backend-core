import { google } from 'googleapis';
import axios from 'axios';
import { EventBridgeEvent } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { refreshAccessToken, getGoogleAuthProvider, CALENDAR_EVENT_TYPES } from '../../libs/utils.ts';
import { ddbDocClient } from '../../../../libs/ddbDocClient.ts';
import { updateItem } from '../../../../src/libs/updateDynamoDBItem.ts';
import { ADVISOR_INTEGRATIONS_TABLE, ADVISOR_CALENDAR_TABLE } from '../../../../libs/config.ts';

const getAllIntegrations = async (advisorId: string) => {
  const items: any[] = [];
  let ExclusiveStartKey;

  do {
    const response = await ddbDocClient.send(
      new QueryCommand({
        TableName: ADVISOR_INTEGRATIONS_TABLE as string,
        KeyConditionExpression: 'advisorId = :s',
        ExpressionAttributeValues: {
          ':s': advisorId,
        },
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

export const handler = async (event: EventBridgeEvent<string, Record<string, any>>) => {
  const { id, advisorId, title, description, start, end, client, status, googleEventId, outlookEventId, category, allDay } = event.detail;
  const detailType = event['detail-type'];
  const integrations = await getAllIntegrations(advisorId as string);

  if (!integrations.length) {
    console.log('No integrations found for advisor %s', advisorId);
    return;
  }

  const is_created = detailType === CALENDAR_EVENT_TYPES.EVENT_CREATED;
  const is_updated = detailType === CALENDAR_EVENT_TYPES.EVENT_UPDATED;
  const is_deleted = is_updated && status === 'inactive';

  const outlookIntegration = integrations.find((i) => i.id === 'outlook');
  const googleIntegration = integrations.find((i) => i.id === 'google');

  if (outlookIntegration) {
    const { refreshToken } = outlookIntegration;
    const newAccessToken = await refreshAccessToken(refreshToken, advisorId as string);
    const eventUrl = 'https://graph.microsoft.com/v1.0/me/events';

    if (is_created && !outlookEventId) {
      const event = {
        subject: title,
        body: {
          contentType: 'HTML',
          content: description,
        },
        start: {
          dateTime: new Date(start as number).toISOString(),
          timeZone: 'UTC',
        },
        end: {
          dateTime: new Date(end as number).toISOString(),
          timeZone: 'UTC',
        },
        categories: [category],
        transactionId: id,
        isAllDay: allDay,
        attendees: [
          {
            emailAddress: {
              address: client?.email,
              name: client?.name,
            },
            type: 'required',
          },
        ],
      };

      console.log('Event to create in Outlook:', event);

      try {
        const response = await axios.post(eventUrl, JSON.stringify(event), {
          headers: {
            Authorization: `Bearer ${newAccessToken}`,
            'Content-Type': 'application/json',
          },
        });
        console.log('Event created in Outlook:', response.data);
        await updateItem(
          ADVISOR_CALENDAR_TABLE as string,
          {
            advisorId,
            id,
          },
          [],
          { outlookEventId: response.data.id },
          true,
          {
            statement: `attribute_exists(advisorId) and attribute_exists(id)`,
          },
        );
      } catch (error) {
        console.error('Error creating event in Outlook:', error.response?.data);
        throw error.response?.data?.error?.message || error.message || error;
      }
    }

    if (is_updated && outlookEventId) {
      const event = {
        subject: title,
        body: {
          contentType: 'HTML',
          content: description,
        },
        start: {
          dateTime: new Date(start as number).toISOString(),
          timeZone: 'UTC',
        },
        end: {
          dateTime: new Date(end as number).toISOString(),
          timeZone: 'UTC',
        },
        attendees: [
          {
            emailAddress: {
              address: client?.email,
              name: client?.name,
            },
            type: 'required',
          },
        ],
      };

      try {
        const response = await axios.patch(`${eventUrl}/${outlookEventId}`, JSON.stringify(event), {
          headers: {
            Authorization: `Bearer ${newAccessToken}`,
            'Content-Type': 'application/json',
          },
        });
        console.log('Event updated in Outlook:', response.data);
      } catch (error) {
        console.error('Error updating event in Outlook:', error.response?.data);
        throw error.response?.data?.error?.message || error.message || error;
      }
    }

    if (is_deleted && outlookEventId) {
      try {
        const response = await axios.delete(`${eventUrl}/${outlookEventId}`, {
          headers: {
            Authorization: `Bearer ${newAccessToken}`,
            'Content-Type': 'application/json',
          },
        });
        console.log('Event deleted in Outlook:', response.data);
      } catch (error) {
        console.error('Error deleting event in Outlook:', error.response?.data);
        throw error.response?.data?.error?.message || error.message || error;
      }
    }
  }
  // google integration starting here
  if (googleIntegration) {
    const { refreshToken } = googleIntegration;
    const oauth2Client = await getGoogleAuthProvider(refreshToken);
    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    if (is_created) {
      try {
        const response = await calendar.events.insert({
          calendarId: 'primary',
          requestBody: {
            summary: title as string,
            description: description as string,
            extendedProperties: {
              private: {
                advisorId: advisorId as string,
                eventId: id as string,
              },
            },
            start: {
              dateTime: new Date(start as number).toISOString(),
              timeZone: 'UTC',
            },
            end: {
              dateTime: new Date(end as number).toISOString(),
              timeZone: 'UTC',
            },
            attendees: client?.email
              ? [
                  {
                    email: client.email,
                    displayName: client.name || '',
                  },
                ]
              : [],
          },
        });

        console.log('Event created in Google Calendar:');
        await updateItem(
          ADVISOR_CALENDAR_TABLE as string,
          {
            advisorId,
            id,
          },
          [],
          { googleEventId: response?.data?.id },
          true,
          {
            statement: `attribute_exists(advisorId) and attribute_exists(id)`,
          },
        );
      } catch (error) {
        console.error('Error creating event in Google Calendar:', error);
        throw error;
      }
    }

    if (is_updated && googleEventId) {
      try {
        const response = await calendar.events.update({
          calendarId: 'primary',
          eventId: googleEventId as string,
          requestBody: {
            summary: title as string,
            description: description as string,
            start: {
              dateTime: new Date(start as number).toISOString(),
              timeZone: 'UTC',
            },
            end: {
              dateTime: new Date(end as number).toISOString(),
              timeZone: 'UTC',
            },
            attendees: client?.email
              ? [
                  {
                    email: client.email,
                    displayName: client.name || '',
                  },
                ]
              : [],
          },
        });

        console.log('Event updated in Google Calendar:', response.data);
      } catch (error) {
        console.error('Error updating event in Google Calendar:', error);
        throw error;
      }
    }

    if (is_deleted && googleEventId) {
      try {
        const response = await calendar.events.delete({
          calendarId: 'primary',
          eventId: googleEventId as string,
        });

        console.log('Event deleted in Google Calendar:', response.data);
      } catch (error) {
        console.error('Error deleting event in Google Calendar:', error);
        throw error;
      }
    }
  }
};
