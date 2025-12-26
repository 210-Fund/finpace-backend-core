import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { ADVISOR_INTEGRATIONS_TABLE, FIRM_INTEGRATIONS_TABLE } from '../../../libs/config';

export const updateRefreshToken = async ({ refreshToken, firmId, advisorId, integration }) => {
  const Key = advisorId ? { advisorId, id: integration } : { firmId, id: integration };
  const table = advisorId ? ADVISOR_INTEGRATIONS_TABLE : FIRM_INTEGRATIONS_TABLE;

  await ddbDocClient.send(
    new UpdateCommand({
      TableName: table as string,
      Key,
      UpdateExpression: 'set #rt = :rt, #ua = :ua',
      ExpressionAttributeNames: {
        '#rt': 'refreshToken',
        '#ua': 'updatedAt',
      },
      ExpressionAttributeValues: {
        ':rt': refreshToken,
        ':ua': new Date().toISOString(),
      },
    }),
  );
};
