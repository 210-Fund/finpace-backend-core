import { DeleteCommand, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { SCHEDULED_AUTOMATIONS_TABLE, AUTOMATIONS_TABLE } from '../../../../libs/config';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { getUserInfo } from '../../../../libs/utils';

const getAllAutomationsForFirm = async (firmId: string) => {
  const items: any[] = [];
  let ExclusiveStartKey;

  do {
    const response = await ddbDocClient.send(
      new QueryCommand({
        TableName: AUTOMATIONS_TABLE as string,
        KeyConditionExpression: 'firmId = :s',
        ExpressionAttributeValues: {
          ':s': firmId,
        },
        ExclusiveStartKey,
      }),
    );

    ExclusiveStartKey = response.LastEvaluatedKey;

    if (response.Items?.length) {
      console.log('Got response from query', response.Items.length);
      items.push(...response.Items);
    }
  } while (ExclusiveStartKey);

  return items;
};

const getAllAutomationsForAdvisor = async (advisorId: string) => {
  const items: any[] = [];
  let ExclusiveStartKey;

  do {
    const response = await ddbDocClient.send(
      new QueryCommand({
        TableName: AUTOMATIONS_TABLE,
        KeyConditionExpression: 'advisorId = :s',
        IndexName: 'advisorId-id-index',
        ExpressionAttributeValues: {
          ':s': advisorId,
        },
        ExclusiveStartKey,
      }),
    );

    ExclusiveStartKey = response.LastEvaluatedKey;

    if (response.Items?.length) {
      console.log('Got response from query', response.Items.length);
      items.push(...response.Items);
    }
  } while (ExclusiveStartKey);

  return items;
};

const getAutomation = async (firmId: string, automationId: string) => {
  const response = await ddbDocClient.send(
    new GetCommand({
      TableName: AUTOMATIONS_TABLE as string,
      Key: {
        id: automationId,
        firmId,
      },
    }),
  );

  return response.Item;
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const firmId = reqUser['custom:firmId'];
  const userRole = reqUser['custom:role'];
  const sub = reqUser['sub'];

  const { automationId } = event.pathParameters || {};

  if (userRole === 'client') {
    return sendError(403, { error: 'Operation allowed only for firm-admins and advisors' });
  }

  if (automationId) {
    const automation = await getAutomation(firmId, automationId);

    if (!automation) {
      return sendError(404, { error: 'Automation not found' });
    }

    return formatJSONResponse(automation, event);
  }

  if (userRole === 'firm-admin') {
    const automations = await getAllAutomationsForFirm(firmId);
    return formatJSONResponse(automations, event);
  }

  const automations = await getAllAutomationsForAdvisor(sub);
  return formatJSONResponse(automations, event);
};

export const getScheduledAutomations: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const firmId = reqUser['custom:firmId'];
  const userRole = reqUser['custom:role'];
  const sub = reqUser['sub'];

  if (userRole === 'client') {
    return sendError(403, { error: 'Operation allowed only for firm-admins and advisors' });
  }

  if (userRole === 'firm-admin') {
    const automations = await ddbDocClient.send(
      new QueryCommand({
        TableName: SCHEDULED_AUTOMATIONS_TABLE,
        IndexName: 'firmId-blueprintId-index',
        KeyConditionExpression: 'firmId = :s',
        ExpressionAttributeValues: {
          ':s': `${firmId}`,
        },
      }),
    );
    return formatJSONResponse(automations.Items || [], event);
  }

  const automations = await ddbDocClient.send(
    new QueryCommand({
      TableName: SCHEDULED_AUTOMATIONS_TABLE,
      KeyConditionExpression: 'firmIdAdvisorId = :s',
      ExpressionAttributeValues: {
        ':s': `${firmId}#${sub}`,
      },
    }),
  );
  return formatJSONResponse(automations.Items || [], event);
};

export const deleteScheduledAutomation: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const firmId = reqUser['custom:firmId'];
  const userRole = reqUser['custom:role'];
  const sub = reqUser['sub'];

  const { automationId } = event.pathParameters || {};

  if (userRole === 'client') {
    return sendError(403, { error: 'Operation allowed only for firm-admins and advisors' });
  }

  if (userRole === 'firm-admin') {
    const automation = await ddbDocClient.send(
      new QueryCommand({
        TableName: SCHEDULED_AUTOMATIONS_TABLE,
        IndexName: 'firmId-blueprintId-index',
        KeyConditionExpression: 'firmId = :s AND blueprintId = :b',
        ExpressionAttributeValues: {
          ':s': firmId,
          ':b': automationId,
        },
      }),
    );

    if (!automation.Items?.length) {
      return sendError(404, { error: 'Automation not found' });
    }

    const dbAutomation = automation.Items[0];

    await ddbDocClient.send(
      new DeleteCommand({
        TableName: SCHEDULED_AUTOMATIONS_TABLE,
        Key: {
          firmIdAdvisorId: `${firmId}#${dbAutomation.advisorId}`,
          blueprintId: automationId,
        },
      }),
    );

    return formatJSONResponse({ message: 'Deleted' }, event);
  }

  await ddbDocClient.send(
    new DeleteCommand({
      TableName: SCHEDULED_AUTOMATIONS_TABLE,
      Key: {
        firmIdAdvisorId: `${firmId}#${sub}`,
        blueprintId: automationId,
      },
    }),
  );

  return formatJSONResponse({ message: 'Deleted' }, event);
};
