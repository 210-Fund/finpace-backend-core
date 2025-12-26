import axios from 'axios';
import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { google } from 'googleapis';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { getGoogleAuthProvider, refreshAccessToken } from '../../libs/utils.ts';
import { ddbDocClient } from '../../../../libs/ddbDocClient.ts';
import { sendError } from '../../../../libs/apiGateway.ts';
import { ADVISOR_CALENDAR_TABLE, ADVISOR_INTEGRATIONS_TABLE } from '../../../../libs/config.ts';
import { updateItem } from '../../../../src/libs/updateDynamoDBItem.ts';

function mapGoogleEventProperties(event) {
  return {
    googleEventId: event.id,
    status: event.status === 'confirmed' ? 'active' : 'inactive',
    title: event.summary || '',
    description: event.description || '',
    start: event.start.dateTime ? new Date(event.start.dateTime).getTime() : new Date(event.start.date).getTime(),
    end: event.end.dateTime ? new Date(event.end.dateTime).getTime() : new Date(event.end.date).getTime(),
    allDay: event.start.date ? true : false,
  };
}

const getTokensByAdvisorId = async (advisorId: string, id: string) => {
  const command = new GetCommand({
    TableName: ADVISOR_INTEGRATIONS_TABLE as string,
    Key: {
      advisorId,
      id,
    },
  });

  const { Item } = await ddbDocClient.send(command);

  const { refreshToken, syncToken } = Item as { refreshToken: string; syncToken: string };

  return { refreshToken, syncToken };
};

const insertIntoCalendarTable = async (event: object) => {
  try {
    await ddbDocClient.send(
      new PutCommand({
        TableName: ADVISOR_CALENDAR_TABLE,
        Item: event,
      }),
    );
  } catch (e) {
    console.error('Error while creating event', e);
    return sendError(500, { error: `Unable to create event: ${e.message}` });
  }
};

const updateCalendarTable = async (event: any, advisorId: string) => {
  {
    await updateItem(
      ADVISOR_CALENDAR_TABLE as string,
      {
        advisorId,
        id: event.id,
      },
      [],
      {
        status: event.status,
        title: event.title,
        description: event.description,
        start: event.start,
        end: event.end,
        allDay: event.start?.date ? true : false,
      },
      true,
      {
        statement: `attribute_exists(advisorId) and attribute_exists(id)`,
      },
    );
  }
};

const saveSyncTokenToDatabase = async (advisorId: string, id: string, syncToken: string) => {
  await updateItem(
    ADVISOR_INTEGRATIONS_TABLE as string,
    {
      advisorId,
      id,
    },
    [],
    { syncToken },
    true,
    {
      statement: `attribute_exists(advisorId) and attribute_exists(id)`,
    },
  );
};

const getOutlookEventDetails = async (newAccessToken, outlookEventId) => {
  const url = `https://graph.microsoft.com/v1.0/me/events/${outlookEventId}?$select=subject,body,bodyPreview,organizer,attendees,start,end,location,transactionId&$top=50`;
  const headers = { Authorization: `Bearer ${newAccessToken}` };

  try {
    const response = await axios.get(url, { headers });
    return response.data;
  } catch (error) {
    if (error.response && error.response.status === 404) {
      return { status: 404 };
    } else {
      console.error('Error fetching calendar events:', error.response);
      throw error;
    }
  }
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  console.log('event callback %o', event);
  const { validationToken } = event.queryStringParameters || {};
  const { integration, advisorId } = event.pathParameters || {};

  if (validationToken) {
    // it means it is a validation request from outlook
    return {
      statusCode: 200,
      body: validationToken,
    };
  }

  if (integration === 'outlook') {
    try {
      const outlookEventId = JSON.parse(event.body as string)?.value[0]?.resourceData?.id;
      const { refreshToken } = await getTokensByAdvisorId(advisorId!, 'outlook');
      const newAccessToken = await refreshAccessToken(refreshToken, advisorId);
      const changeEventDetail = await getOutlookEventDetails(newAccessToken, outlookEventId);
      const id = changeEventDetail?.transactionId;

      const data = await ddbDocClient.send(
        new QueryCommand({
          TableName: ADVISOR_CALENDAR_TABLE,
          IndexName: 'advisorId-outlookEventId-index',
          KeyConditionExpression: 'advisorId = :advisorId and outlookEventId = :outlookEventId',
          ExpressionAttributeValues: {
            ':outlookEventId': outlookEventId,
            ':advisorId': advisorId,
          },
        }),
      );

      const item = data?.Items?.[0];

      if (changeEventDetail?.status === 404) {
        if (item) {
          await updateItem(
            ADVISOR_CALENDAR_TABLE as string,
            {
              advisorId,
              id: item.id,
            },
            [],
            { status: 'inactive' },
            true,
            {
              statement: `attribute_exists(advisorId) and attribute_exists(id)`,
            },
          );
        }

        return {
          statusCode: 200,
          body: JSON.stringify('deleted'),
        };
      }

      const oldClient = item?.client;
      const newClient = {
        id: '',
        name: changeEventDetail?.attendees[0]?.emailAddress?.name,
        email: changeEventDetail?.attendees[0]?.emailAddress?.address,
      };

      if (oldClient?.id && oldClient?.email === newClient?.email) {
        // TODO: in future, either create a new client or find all the clients with this email and use that id
        newClient.id = oldClient.id;
      }

      // new event created in outlook which is not present in calendar table, upsert it to calendar table
      const dbEvent = {
        advisorId,
        id,
        title: changeEventDetail?.subject,
        description: changeEventDetail?.bodyPreview,
        start: new Date(changeEventDetail?.start?.dateTime).getTime(),
        end: new Date(changeEventDetail?.end?.dateTime).getTime(),
        allDay: changeEventDetail?.isAllDay,
        category: changeEventDetail?.categories?.[0] || '',
        client: newClient,
        outlookEventId: changeEventDetail?.id,
        status: 'active',
        createdAt: new Date().toISOString(),
      };

      await ddbDocClient.send(
        new PutCommand({
          TableName: ADVISOR_CALENDAR_TABLE,
          Item: dbEvent,
        }),
      );

      return {
        statusCode: 200,
        body: JSON.stringify('success'), // Fix: Return an empty object instead of null
      };
    } catch (err) {
      console.error(err);
      return sendError(500, { error: err.message });
    }
  }

  if (integration === 'google') {
    try {
      // eslint-disable-next-line prefer-const
      let { refreshToken, syncToken } = await getTokensByAdvisorId(advisorId!, 'google');
      const oauth2Client = await getGoogleAuthProvider(refreshToken);
      const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

      // create a sync with google calendar
      // get all the events from google calendar
      let nextPageToken;
      const events: any[] = [];

      // TODO: if syncToken is empty, then get all the events from google calendar from last 1 month
      do {
        const eventsResponse = await calendar.events
          .list({
            calendarId: 'primary',
            syncToken, // Do not send syncToken if nextPageToken is present
            pageToken: nextPageToken,
            singleEvents: true,
            showDeleted: true,
          })
          .catch((err) => {
            // bad syncToken
            console.error('error while syncing with google', err);
            if (err.response?.status === 410) {
              syncToken = '';
              return calendar.events.list({
                calendarId: 'primary',
                syncToken,
                pageToken: nextPageToken,
                singleEvents: true,
                showDeleted: true,
              });
            }
            throw err;
          });

        const items = eventsResponse.data.items || [];
        events.push(...items);
        nextPageToken = eventsResponse.data.nextPageToken;

        if (!nextPageToken) {
          syncToken = eventsResponse.data.nextSyncToken || '';
          await saveSyncTokenToDatabase(advisorId!, 'google', syncToken);
        }
      } while (nextPageToken);

      console.log('events returned from google:', events.length);

      const yesterday = new Date();
      // subtract one day from current date
      yesterday.setDate(yesterday.getDate() - 1);

      const updatedEvents = events
        .filter(
          (event) => event.extendedProperties?.private?.eventId && event.start?.dateTime && new Date(event.start.dateTime) > yesterday,
        )
        .map((event) => {
          const updatedEvent = mapGoogleEventProperties(event);
          return { ...updatedEvent, id: event.extendedProperties?.private?.eventId };
        });

      const newEvents = events
        .filter(
          (event) => !event.extendedProperties?.private?.eventId && event.start?.dateTime && new Date(event.start.dateTime) > yesterday,
        )
        .map((event) => {
          const newEvent = mapGoogleEventProperties(event);
          return {
            ...newEvent,
            id: newEvent.googleEventId,
            advisorId,
            client: { name: event.attendees?.[0]?.displayName || '', email: event.attendees?.[0]?.email || '' },
          };
        });

      console.log('newEvents:', newEvents.length);
      console.log('updatedEvents:', updatedEvents.length);

      await Promise.all(updatedEvents.map((event) => updateCalendarTable(event, advisorId!)));

      await Promise.all(
        newEvents.map((event) =>
          Promise.all([
            calendar.events.patch({
              calendarId: 'primary',
              eventId: event.googleEventId,
              requestBody: {
                extendedProperties: {
                  private: {
                    eventId: event.id,
                  },
                },
              },
            }),
            insertIntoCalendarTable(event),
          ]),
        ),
      );
    } catch (err) {
      console.error('error processing callback from google', err);
      return sendError(500, { error: err.message });
    }
  }

  return {
    statusCode: 200,
    body: JSON.stringify({}),
  };
};
