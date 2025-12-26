import { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { DeleteCommand, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { ADVISORS_TABLE, ZAPIER_TABLE } from '../../../libs/config';

export const checkZapierAuth: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { apiKey } = JSON.parse(event.body as string);

  if (!apiKey) {
    return sendError(400, { error: 'Missing apiKey' });
  }

  const [firmId, advisorId] = Buffer.from(apiKey, 'base64').toString('utf-8').split('::');

  if (!firmId || !advisorId) {
    return sendError(400, { error: 'Invalid apiKey' });
  }

  const advisorsDetails = await ddbDocClient
    .send(
      new GetCommand({
        TableName: ADVISORS_TABLE,
        Key: { firmId, id: advisorId },
      }),
    )
    .then((res) => res.Item);

  if (!advisorsDetails) {
    return sendError(404, { error: 'Advisor not found' });
  }

  const name = advisorsDetails.name || `${advisorsDetails.firstName || ''} ${advisorsDetails.lastName || ''}`.trim();

  return formatJSONResponse({ advisorId, firmId, email: advisorsDetails.email, name }, event);
};

export const subscribeZapier: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  console.log('subscribeZapier event %o', event);
  const { apiKey, targetUrl, type } = JSON.parse(event.body as string);

  if (!apiKey || !type || !targetUrl) {
    return sendError(400, { error: 'Missing apiKey, type or targetUrl' });
  }

  await ddbDocClient.send(
    new PutCommand({
      TableName: ZAPIER_TABLE,
      Item: {
        tenantIdadvisorId: Buffer.from(apiKey, 'base64').toString('utf-8'),
        type,
        targetUrl,
        subscribedAt: new Date().toISOString(),
      },
    }),
  );

  return formatJSONResponse({ apiKey, type }, event);
};

export const unsubscribeZapier: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  console.log('unsubscribeZapier event %o', event);

  const { apiKey, type } = JSON.parse(event.body as string);

  if (!apiKey || !type) {
    return sendError(400, { error: 'Missing apiKey or type' });
  }

  await ddbDocClient.send(
    new DeleteCommand({ TableName: ZAPIER_TABLE, Key: { tenantIdadvisorId: Buffer.from(apiKey, 'base64').toString('utf-8'), type } }),
  );

  return formatJSONResponse({ message: 'Success' }, event);
};

export const sampleData: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { type } = event.queryStringParameters || {};

  if (type === 'client') {
    return formatJSONResponse(
      [
        {
          name: 'John Doe',
          email: 'john@finpace.com',
        },
      ],
      event,
    );
  }

  if (type === 'form') {
    return formatJSONResponse(
      [
        {
          status: 'draft',
          templateId: 'templateId',
          createdAt: '2024-08-25T14:10:11.904Z',
          currentReviewerRole: 'advisor',
          firmId: 'thetechco',
          clientId: 'client-uuid',
          formTitle: 'Title of the form',
          submission: {
            'templateId::0': {
              firstName: 'Joe',
              lastName: 'Johnson',
              email: 'joe@gmail.com',
            },
          },
          advisorId: 'advisorId',
          id: 'formId',
        },
      ],
      event,
    );
  }

  return formatJSONResponse([], event);
};

export const inbounds: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  console.log('inbounds event %o', event);
  // const { apiKey, type, payload } = JSON.parse(event.body as string);

  return formatJSONResponse({ message: 'Success' }, event);
};
