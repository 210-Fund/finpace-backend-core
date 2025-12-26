import { PutEventsCommand, EventBridgeClient } from '@aws-sdk/client-eventbridge';

import { AWS_REGION, EVENT_BUS } from './config';

let client = new EventBridgeClient({ region: AWS_REGION });

if (process.env.IS_OFFLINE) {
  client = new EventBridgeClient({
    endpoint: 'http://127.0.0.1:4010',
    region: AWS_REGION,
  });
}

export enum ChangeLevel {
  FirmAdmin = 'FIRM_ADMIN',
  Firm = 'FIRM',
  Advisor = 'ADVISOR',
  Client = 'CLIENT',
}

type Notification = {
  notificationType: string;
  payload: Record<string, unknown>;
  firmId: string;
  changeLevel: ChangeLevel;
  advisorId?: string;
  clientId?: string;
  sourceFunction?: string;
};

export type EventBridgeMessage = {
  source: string;
  detailType: string;
  detail: Record<string, unknown>;
};
/**
 *
 * @param {object} notify
 *  changeLevel
 *    firm means it's a change at firm level. Examples: templates, integrations, firm settings, firm name or email, new or updated advisor
 *    advisor means it's a change for a particular advisor. Examples: advior integration, new or updated client, when a client signs an envelope etc
 *    client means it's a change for a particular client. Examples: a new form assigned.
 */
export const notify = async (notification: Notification) => {
  await client.send(
    new PutEventsCommand({
      Entries: [
        {
          Detail: JSON.stringify(notification),
          DetailType: 'Bitsy Notification',
          EventBusName: EVENT_BUS,
          Source: notification.sourceFunction,
        },
      ],
    }),
  );
  console.log(`Sent notification to event bus: ${EVENT_BUS}`);
};

export const sendMessageToEventBridge = async (message: EventBridgeMessage) => {
  await client.send(
    new PutEventsCommand({
      Entries: [
        {
          Detail: JSON.stringify(message.detail),
          DetailType: message.detailType,
          EventBusName: EVENT_BUS,
          Source: message.source,
        },
      ],
    }),
  );
  console.log(`Sent message to event bus: ${EVENT_BUS}`);
};

export const triggerZapier = async (payload: unknown) => {
  await client.send(
    new PutEventsCommand({
      Entries: [
        {
          Detail: JSON.stringify(payload),
          DetailType: 'Zapier Trigger',
          EventBusName: EVENT_BUS,
          Source: 'serverless-app',
        },
      ],
    }),
  );
  console.log(`Sent zapier notification to event bus: ${EVENT_BUS}`);
};

export const postEnvelopeProcessingEvent = async (payload: unknown) => {
  await client.send(
    new PutEventsCommand({
      Entries: [
        {
          Detail: JSON.stringify(payload),
          DetailType: 'Post Envelope Processing',
          EventBusName: EVENT_BUS,
          Source: 'serverless-app',
        },
      ],
    }),
  );
  console.log(`Sent notification (Post Envelope Processing) to event bus: ${EVENT_BUS}`);
};

export const postFormCreationEvent = async (payload: unknown) => {
  await client.send(
    new PutEventsCommand({
      Entries: [
        {
          Detail: JSON.stringify(payload),
          DetailType: 'Post Form Creation Processing',
          EventBusName: EVENT_BUS,
          Source: 'serverless-app',
        },
      ],
    }),
  );
  console.log(`Sent notification (Post Form Creation Processing) to event bus: ${EVENT_BUS}`);
};

export const postClientCreationEvent = async (payload: unknown) => {
  await client.send(
    new PutEventsCommand({
      Entries: [
        {
          Detail: JSON.stringify(payload),
          DetailType: 'Post Client Creation Processing',
          EventBusName: EVENT_BUS,
          Source: 'serverless-app',
        },
      ],
    }),
  );
  console.log(`Sent notification (Post Client Creation Processing) to event bus: ${EVENT_BUS}`);
};

export const sendNotification = async (notification: any) => {
  await client.send(
    new PutEventsCommand({
      Entries: [
        {
          Detail: JSON.stringify(notification.payload),
          DetailType: notification.notificationType,
          EventBusName: EVENT_BUS,
          Source: notification.sourceFunction,
        },
      ],
    }),
  );
  console.log(`Sent notification to event bus: ${EVENT_BUS}`);
};
