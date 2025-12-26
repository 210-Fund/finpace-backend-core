import { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { importHandler } from '../../handlers/import-handler';
import { getUserInfo } from '../../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { AUTOMATIONS_TABLE, SCHEDULED_AUTOMATIONS_TABLE } from '../../../../libs/config';
import { sendNotification } from '../../../../libs/pub';

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  console.log('reqUser', reqUser);
  const {
    type,
    subtype,
    integration,
    integrationOwner,
    csvPath,
    disclosures,
    forms,
    advisorId,
    clientEmail,
    clientType,
    integrationContactId,
    tags,
    frequency,
    sync = false,
  } = JSON.parse(event.body as string);

  // "type": "import",
  // "subtype": "integration|csv",
  // "integration": "redtail|wealthbox",
  // "integrationOwner": "advisor|firm",
  // "csvPath": "s3://url",
  // "disclosures": ["", ""],
  // "forms": ["formId1", "formId2"]

  // insert into database a new automation entry with status submitted
  // post the message into event bridge, and return the 202 accepted
  // the reason not to do validations here is because sometimes validations might mean
  // redtail connection isn't valid, or maybe csv file isn't valid
  // so in the event bridge process function, first change the status to started
  // then do the validations, and if there's an error, change the automation job status to failed
  // another good idea can be to upload the failure results in a csv with each client
  // so that csv will have each client that's being imported either via redtail/wealthbox/csv, and status and failure reason
  // TARAN to add a table or maybe sub list in the left, automations > start
  // and automations > list
  // once automation is done, change the status to finished/error
  // we should also save submittedAt, startedAt, finishedAt, or erroredAt etc.

  const name = reqUser['name'];
  const email = reqUser['email'];
  const firmId = reqUser['custom:firmId'];
  const sub = reqUser['sub'];

  if (reqUser.isClient) {
    return sendError(403, { error: 'Only firm admins and advisors can start automations.' });
  }

  if (sync) {
    console.log('sync automation');
    const response = await importHandler({
      detail: {
        type,
        subtype,
        integration,
        integrationOwner,
        csvPath,
        disclosures,
        forms,
        advisorId,
        firmId,
        clientEmail,
        clientType,
        integrationContactId,
        tags,
      },
    });

    return formatJSONResponse(response, event);
  }

  const uniqueId = `${Date.now()}`;

  const Item: any = {
    type,
    subtype,
    integration,
    integrationOwner,
    csvPath,
    disclosures,
    forms,
    advisorId: advisorId || sub,
    firmId,
    clientEmail,
    clientType,
    integrationContactId,
    tags,
    frequency,
    submitterId: sub,
    submitterName: name,
    submitterEmail: email,
  };

  if (frequency) {
    Item.blueprintId = uniqueId;
    Item.firmIdAdvisorId = `${firmId}#${advisorId || sub}`;
    // TODO: add a check to see if a similar automation already exists, then update it
    await ddbDocClient.send(
      new PutCommand({
        TableName: SCHEDULED_AUTOMATIONS_TABLE as string,
        Item,
      }),
    );
  } else {
    Item.id = uniqueId;
    Item.status = 'submitted';
    Item.submittedAt = new Date().toISOString();

    await ddbDocClient.send(
      new PutCommand({
        TableName: AUTOMATIONS_TABLE as string,
        Item,
      }),
    );

    await sendNotification({
      notificationType: 'Start Automation',
      payload: Item,
      sourceFunction: context.functionName,
    });
  }

  return formatJSONResponse(Item, event);
};

export const orchestrator = async () => {
  const { Items } = await ddbDocClient.send(
    new ScanCommand({
      TableName: SCHEDULED_AUTOMATIONS_TABLE as string,
    }),
  );

  if (!Items) {
    console.log('No items found');
    return;
  }

  for (const item of Items) {
    const { frequency, lastTriggeredAt } = item;
    const now = new Date().getTime();
    const lastTriggered = new Date(lastTriggeredAt).getTime();
    const diff = now - lastTriggered;

    // frequency is in hours
    const frequencyInMs = frequency * 60 * 60 * 1000;
    if (diff > frequencyInMs) {
      await ddbDocClient.send(
        new UpdateCommand({
          TableName: SCHEDULED_AUTOMATIONS_TABLE as string,
          Key: { blueprintId: item.blueprintId, firmIdAdvisorId: item.firmIdAdvisorId },
          UpdateExpression: 'SET lastTriggeredAt = :lt',
          ExpressionAttributeValues: {
            ':lt': new Date().toISOString(),
          },
        }),
      );

      await sendNotification({
        notificationType: 'Start Automation',
        payload: {
          ...item,
          id: `${Date.now()}`,
          submittedAt: new Date().toISOString(),
          status: 'submitted',
        },
        sourceFunction: 'orchestrator',
      });
    }
  }
};
