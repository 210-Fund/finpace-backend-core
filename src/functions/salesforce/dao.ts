import camelcaseKeys from 'camelcase-keys';
import { PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { defaultFieldMappings } from '../integrations/utils';
import { ADVISOR_INTEGRATIONS_TABLE, FIRM_INTEGRATIONS_TABLE } from '../../../libs/config';

export const saveIntegration = async ({ firmId, role, sub, token }) => {
  const itemInfo = {
    firmId,
    advisorId: role === 'advisor' ? sub : undefined,
    id: 'salesforce',
    token: camelcaseKeys(token, { deep: true }),
    status: 'active',
    fields: defaultFieldMappings['salesforce'],
  };

  const table = role === 'firm-admin' ? FIRM_INTEGRATIONS_TABLE : ADVISOR_INTEGRATIONS_TABLE;

  await ddbDocClient.send(new PutCommand({ TableName: table as string, Item: itemInfo }));
};

export const updateAccessToken = async ({ firmId, role, sub, accessToken }) => {
  console.log({ firmId, role, sub, accessToken });

  const Key = role === 'advisor' ? { advisorId: sub, id: 'salesforce' } : { firmId, id: 'salesforce' };
  const table = role === 'firm-admin' ? FIRM_INTEGRATIONS_TABLE : ADVISOR_INTEGRATIONS_TABLE;

  await ddbDocClient.send(
    new UpdateCommand({
      TableName: table as string,
      Key,
      UpdateExpression: 'set #t.#at = :at',
      ExpressionAttributeNames: {
        '#t': 'token',
        '#at': 'accessToken',
      },
      ExpressionAttributeValues: {
        ':at': accessToken,
      },
    }),
  );
};
