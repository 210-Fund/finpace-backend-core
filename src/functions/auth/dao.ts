import { defaultFieldMappings } from '../integrations/utils';
import { PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { FIRM_INTEGRATIONS_TABLE, ADVISOR_INTEGRATIONS_TABLE } from '../../../libs/config';

export const saveIntegration = async ({
  firmId,
  role,
  sub,
  accessToken,
  refreshToken,
  integration,
  accessTokenExpiry,
  subscriptionId = undefined,
  subsExpiryTime = undefined,
  externalResourceId = undefined,
}: any) => {
  const date = new Date().toISOString();
  const itemInfo = {
    firmId,
    accessToken,
    refreshToken,
    subscriptionId,
    subsExpiryTime,
    externalResourceId,
    accessTokenExpiry,
    advisorId: role === 'advisor' ? sub : undefined,
    id: integration,
    status: 'active',
    fields: defaultFieldMappings[integration],
    createdAt: date,
    updatedAt: date,
  };

  const table = role === 'firm' ? FIRM_INTEGRATIONS_TABLE : ADVISOR_INTEGRATIONS_TABLE;

  await ddbDocClient.send(new PutCommand({ TableName: table as string, Item: itemInfo }));
};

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

const getAllIntegrations = async (role: string, integration?: string) => {
  const table = role === 'firm' ? FIRM_INTEGRATIONS_TABLE : ADVISOR_INTEGRATIONS_TABLE;
  const items: unknown[] = [];
  let ExclusiveStartKey;

  const params = {
    TableName: table as string,
    ExclusiveStartKey,
  };

  if (integration) {
    params['FilterExpression'] = '#id = :id';
    params['ExpressionAttributeNames'] = {
      '#id': 'id',
    };
    params['ExpressionAttributeValues'] = {
      ':id': integration,
    };
  }

  do {
    const response = await ddbDocClient.send(new ScanCommand(params));

    ExclusiveStartKey = response.LastEvaluatedKey;
    params.ExclusiveStartKey = ExclusiveStartKey;

    if (response.Items?.length) {
      console.log('Got response from query', response.Items.length);
      items.push(...response.Items);
    }
  } while (ExclusiveStartKey);

  return items;
};

export const getIntegrations = async (integration?: string) => {
  const [advisorIntegrations, firmIntegrations] = await Promise.all([
    getAllIntegrations('advisor', integration),
    getAllIntegrations('firm', integration),
  ]);

  return { advisorIntegrations, firmIntegrations };
};
