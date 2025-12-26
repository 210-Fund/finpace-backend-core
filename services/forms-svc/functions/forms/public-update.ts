import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { cloneDeep, isEqual } from 'lodash';
import { updateItem } from '../../../../libs/updateDynamoDBItem';
import { CLIENTS_TABLE, FORMS_TABLE, TEMPLATES_TABLE } from '../../../../libs/config';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { FINPACE_CLIENT_DEFAULT_FIELDS } from './fields';
import { createNotifications } from '../../../../src/libs/createFormNotifications';

const updateClient = async ({ originalItem, updatedItem }) => {
  const { firmId, templateId, clientId } = originalItem;
  const finalSubmission = updatedItem.submission || originalItem.submission;

  const [template, oldClient] = await Promise.all([
    ddbDocClient
      .send(
        new GetCommand({
          TableName: TEMPLATES_TABLE,
          Key: { firmId, id: templateId },
        }),
      )
      .then((res) => res.Item),
    ddbDocClient
      .send(
        new GetCommand({
          TableName: CLIENTS_TABLE,
          Key: { firmId, id: clientId },
        }),
      )
      .then((res) => res.Item),
  ]);

  if (!template || !oldClient) {
    throw new Error('Template/client not found');
  }

  const { clientCanCompleteForm, isSigningEvent } = template;

  if (!clientCanCompleteForm || isSigningEvent) {
    console.log('Client cannot complete form', clientCanCompleteForm, isSigningEvent);
    return;
  }

  const clientValues = finalSubmission[`${templateId}::0`];

  if (!clientValues) {
    console.log('Client values not found');
    return;
  }

  const oldStatus = originalItem.status;
  const newStatus = updatedItem.status;

  if (oldStatus !== 'completed' && newStatus === 'completed') {
    // diff the clientValues with the client
    const newCustom = {};
    const newNormal = {};

    for (const key in clientValues) {
      if (!clientValues[key]) {
        continue;
      }

      if (FINPACE_CLIENT_DEFAULT_FIELDS.includes(key)) {
        // lodash isEqual can be used here, to compare oldClient and clientValues
        if (!isEqual(oldClient[key], clientValues[key])) {
          newNormal[key] = clientValues[key];
        }
      } else {
        newCustom[key] = clientValues[key];
      }
    }

    if (!Object.keys(newNormal).length && !Object.keys(newCustom).length) {
      console.log('No changes in client values');
      return;
    }

    await updateItem(
      CLIENTS_TABLE,
      { firmId, id: clientId },
      ['email'],
      {
        ...newNormal,
        custom: {
          ...oldClient.custom,
          ...newCustom,
        },
      },
      true,
    );
  }
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { form } = JSON.parse(event.body!);
  const { formId } = event.pathParameters!;

  const { firmId } = form;

  if (!form || !firmId) {
    return sendError(400, { error: 'form and form.firmId are required in body.' });
  }

  try {
    // ALL_OLD
    const originalItem = await updateItem(
      FORMS_TABLE,
      {
        firmId,
        id: formId,
      },
      ['id', 'firmId', 'advisorId', 'clientId', 'templateId'],
      cloneDeep(form),
      true,
      {
        statement: `firmId = :f and id = :n`,
        values: {
          ':f': firmId,
          ':n': formId,
        },
      },
      'ALL_OLD',
    );

    await Promise.all([
      updateClient({ originalItem: cloneDeep(originalItem), updatedItem: cloneDeep(form) }),
      createNotifications({
        originalItem,
        updatedItem: cloneDeep(form),
      }),
    ]);

    return formatJSONResponse(form as Record<string, object>, event);
  } catch (e) {
    console.error('Error while updating public form', e);

    if (e.name === 'ConditionalCheckFailedException') {
      return sendError(404, { error: `Requested form does not exists.` });
    }

    return sendError(500, { error: `Error while updating form: ${e.message}` });
  }
};
