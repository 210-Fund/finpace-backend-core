import type { APIGatewayEvent, APIGatewayProxyResult } from 'aws-lambda';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { getUserInfo } from '../../../libs/utils';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { GetCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ADVISORS_TABLE, CLIENTS_TABLE, FIRMS_TABLE, ENVELOPES_TABLE, FORMS_TABLE } from '../../../libs/config';

export const getFirmsHandler = async (event: APIGatewayEvent): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  if (!reqUser.isSuperAdmin) {
    return sendError(403, { message: 'Forbidden' });
  }

  const { firmId } = event.pathParameters || {};

  if (!firmId) {
    const firms = await ddbDocClient
      .send(
        new ScanCommand({
          TableName: FIRMS_TABLE,
          ProjectionExpression: '#id, #name, email, createdAt',
          ExpressionAttributeNames: {
            '#id': 'id',
            '#name': 'name',
          },
        }),
      )
      .then((res) => res.Items || []);
    return formatJSONResponse(
      firms.sort((a, b) => {
        const defaultDate = new Date('2022-01-01T00:00:00.000Z');
        const dateA = new Date(a.createdAt || defaultDate);
        const dateB = new Date(b.createdAt || defaultDate);
        return dateB.getTime() - dateA.getTime();
      }),
      event,
    );
  }

  const firm = await ddbDocClient
    .send(
      new GetCommand({
        TableName: FIRMS_TABLE,
        Key: { id: firmId },
      }),
    )
    .then((res) => res.Item);

  if (!firm) {
    return sendError(404, { message: 'Firm not found' });
  }

  return formatJSONResponse(firm, event);
};

export const getUsersHandler = async (event: APIGatewayEvent): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  if (!reqUser.isSuperAdmin) {
    return sendError(403, { message: 'Forbidden' });
  }

  const { firmId, userId } = event.pathParameters || {};

  if (!firmId && !userId) {
    const users: any[] = [];

    let ExclusiveStartKey;
    do {
      const { Items, LastEvaluatedKey } = await ddbDocClient.send(
        new ScanCommand({
          TableName: ADVISORS_TABLE,
          ProjectionExpression: '#id, email, #name, isFirmAdmin, createdAt, firmId',
          ExpressionAttributeNames: {
            '#id': 'id',
            '#name': 'name',
          },
          ExclusiveStartKey,
        }),
      );

      users.push(...(Items || []));

      ExclusiveStartKey = LastEvaluatedKey;
    } while (ExclusiveStartKey);

    return formatJSONResponse(users, event);
  }

  if (userId) {
    const user = await ddbDocClient
      .send(
        new GetCommand({
          TableName: ADVISORS_TABLE,
          Key: { firmId, id: userId },
        }),
      )
      .then((res) => res.Item);

    if (!user) {
      return sendError(404, { message: 'User not found' });
    }

    return formatJSONResponse(user, event);
  }

  const advisors: any[] = [];

  let ExclusiveStartKey;
  do {
    const { Items, LastEvaluatedKey } = await ddbDocClient.send(
      new QueryCommand({
        TableName: ADVISORS_TABLE,
        KeyConditionExpression: 'firmId = :firmId',
        ExpressionAttributeValues: {
          ':firmId': firmId,
        },
        ProjectionExpression: '#id, email, #name, isFirmAdmin, createdAt',
        ExpressionAttributeNames: {
          '#id': 'id',
          '#name': 'name',
        },
        ExclusiveStartKey,
      }),
    );

    advisors.push(...(Items || []));

    ExclusiveStartKey = LastEvaluatedKey;
  } while (ExclusiveStartKey);

  return formatJSONResponse(advisors, event);
};

export const getClientsHandler = async (event: APIGatewayEvent): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  if (!reqUser.isSuperAdmin) {
    return sendError(403, { message: 'Forbidden' });
  }

  const { firmId, clientId } = event.pathParameters || {};

  if (!firmId && !clientId) {
    const clients: any[] = [];

    let ExclusiveStartKey;
    do {
      const { Items, LastEvaluatedKey } = await ddbDocClient.send(
        new ScanCommand({
          TableName: CLIENTS_TABLE,
          ProjectionExpression: '#id, email, #name, createdAt, firmId',
          ExpressionAttributeNames: {
            '#id': 'id',
            '#name': 'name',
          },
          ExclusiveStartKey,
        }),
      );

      clients.push(...(Items || []));

      ExclusiveStartKey = LastEvaluatedKey;
    } while (ExclusiveStartKey);

    return formatJSONResponse(clients, event);
  }

  if (firmId && !clientId) {
    const clients: any[] = [];

    let ExclusiveStartKey;
    do {
      const { Items, LastEvaluatedKey } = await ddbDocClient.send(
        new QueryCommand({
          TableName: CLIENTS_TABLE,
          KeyConditionExpression: 'firmId = :firmId',
          ExpressionAttributeValues: {
            ':firmId': firmId,
          },
          ProjectionExpression: '#id, email, #name, createdAt',
          ExpressionAttributeNames: {
            '#id': 'id',
            '#name': 'name',
          },
          ExclusiveStartKey,
        }),
      );

      clients.push(...(Items || []));

      ExclusiveStartKey = LastEvaluatedKey;
    } while (ExclusiveStartKey);

    return formatJSONResponse(clients, event);
  }

  const client = await ddbDocClient
    .send(
      new GetCommand({
        TableName: CLIENTS_TABLE,
        Key: { firmId, id: clientId },
      }),
    )
    .then((res) => res.Item);

  if (!client) {
    return sendError(404, { message: 'Client not found' });
  }

  return formatJSONResponse(client, event);
};

export const getEnvelopesHandler = async (event: APIGatewayEvent): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  if (!reqUser.isSuperAdmin) {
    return sendError(403, { message: 'Forbidden' });
  }

  const { firmId, envelopeId } = event.pathParameters || {};

  if (!firmId && !envelopeId) {
    const envelopes: any[] = [];

    let ExclusiveStartKey;
    do {
      const { Items, LastEvaluatedKey } = await ddbDocClient.send(
        new ScanCommand({
          TableName: ENVELOPES_TABLE,
          ProjectionExpression: '#id, #title, createdAt, firmId, #status',
          ExpressionAttributeNames: {
            '#id': 'id',
            '#title': 'title',
            '#status': 'status',
          },
          ExclusiveStartKey,
        }),
      );

      envelopes.push(...(Items || []));

      ExclusiveStartKey = LastEvaluatedKey;
    } while (ExclusiveStartKey);

    return formatJSONResponse(envelopes, event);
  }

  if (firmId && !envelopeId) {
    const envelopes: any[] = [];

    let ExclusiveStartKey;
    do {
      const { Items, LastEvaluatedKey } = await ddbDocClient.send(
        new QueryCommand({
          TableName: ENVELOPES_TABLE,
          KeyConditionExpression: 'firmId = :firmId',
          ExpressionAttributeValues: {
            ':firmId': firmId,
          },
          ProjectionExpression: '#id, #title, createdAt, #status',
          ExpressionAttributeNames: {
            '#id': 'id',
            '#title': 'title',
            '#status': 'status',
          },
          ExclusiveStartKey,
        }),
      );

      envelopes.push(...(Items || []));

      ExclusiveStartKey = LastEvaluatedKey;
    } while (ExclusiveStartKey);

    return formatJSONResponse(envelopes, event);
  }

  const envelope = await ddbDocClient
    .send(
      new GetCommand({
        TableName: ENVELOPES_TABLE,
        Key: { firmId, id: envelopeId },
      }),
    )
    .then((res) => res.Item);

  if (!envelope) {
    return sendError(404, { message: 'Envelope not found' });
  }

  return formatJSONResponse(envelope, event);
};

export const getFormsHandler = async (event: APIGatewayEvent): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  if (!reqUser.isSuperAdmin) {
    return sendError(403, { message: 'Forbidden' });
  }

  const { firmId, formId } = event.pathParameters || {};

  if (!firmId && !formId) {
    const forms: any[] = [];

    let ExclusiveStartKey;
    do {
      const { Items, LastEvaluatedKey } = await ddbDocClient.send(
        new ScanCommand({
          TableName: FORMS_TABLE,
          ProjectionExpression: '#id, createdAt, firmId, #status',
          ExpressionAttributeNames: {
            '#id': 'id',
            '#status': 'status',
          },
          ExclusiveStartKey,
        }),
      );

      forms.push(...(Items || []));

      ExclusiveStartKey = LastEvaluatedKey;
    } while (ExclusiveStartKey);

    return formatJSONResponse(forms, event);
  }

  if (firmId && !formId) {
    const forms: any[] = [];

    let ExclusiveStartKey;
    do {
      const { Items, LastEvaluatedKey } = await ddbDocClient.send(
        new QueryCommand({
          TableName: FORMS_TABLE,
          KeyConditionExpression: 'firmId = :firmId',
          ExpressionAttributeValues: {
            ':firmId': firmId,
          },
          ProjectionExpression: '#id, createdAt, #status',
          ExpressionAttributeNames: {
            '#id': 'id',
            '#status': 'status',
          },
          ExclusiveStartKey,
        }),
      );

      forms.push(...(Items || []));

      ExclusiveStartKey = LastEvaluatedKey;
    } while (ExclusiveStartKey);

    return formatJSONResponse(forms, event);
  }

  const form = await ddbDocClient
    .send(
      new GetCommand({
        TableName: FORMS_TABLE,
        Key: { firmId, id: formId },
      }),
    )
    .then((res) => res.Item);

  if (!form) {
    return sendError(404, { message: 'Form not found' });
  }

  return formatJSONResponse(form, event);
};
