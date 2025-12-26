import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';

import { ENVELOPES_TABLE, FORMS_TABLE } from '../../../libs/config';

export const getEnvelopesForClient = async (clientId: string): Promise<Record<string, any>[]> => {
  const items: Record<string, any>[] = [];
  let ExclusiveStartKey;

  do {
    const res = await ddbDocClient.send(
      new QueryCommand({
        TableName: ENVELOPES_TABLE,
        IndexName: 'clientId-id-index',
        KeyConditionExpression: 'clientId = :clientId',
        ExclusiveStartKey,
        ExpressionAttributeValues: {
          ':clientId': clientId,
        },
      }),
    );

    ExclusiveStartKey = res.LastEvaluatedKey;

    if (res.Items) {
      // Filter out sensitive fields from recipients
      const filteredItems = res.Items.map((item) => {
        if (item.recipients) {
          const filteredRecipients = { ...item.recipients };
          Object.keys(filteredRecipients).forEach((key) => {
            if (filteredRecipients[key]) {
              // eslint-disable-next-line @typescript-eslint/no-unused-vars
              const { userAgent, signatureBase64, initialsBase64, ...cleanRecipient } = filteredRecipients[key];
              filteredRecipients[key] = cleanRecipient;
            }
          });
          return { ...item, recipients: filteredRecipients };
        }
        return item;
      });
      items.push(...filteredItems);
    }
  } while (ExclusiveStartKey);

  return items;
};

export const getFormsForClient = async (clientId: string): Promise<Record<string, any>[]> => {
  const items: Record<string, any>[] = [];
  let ExclusiveStartKey;

  do {
    const res = await ddbDocClient.send(
      new QueryCommand({
        TableName: FORMS_TABLE,
        IndexName: 'clientId-id-index',
        KeyConditionExpression: 'clientId = :clientId',
        ExclusiveStartKey,
        ProjectionExpression: [
          'firmId',
          'id',
          'advisorId',
          'clientId',
          'createdAt',
          'envelopeId',
          'currentReviewerRole',
          'reviewers',
          'dateSent',
          'formTitle',
          'isSigningEvent',
          'isPublic',
          'templateId',
          '#status',
        ].join(', '),
        FilterExpression: '#status IN (:draft, :sent, :completed)',
        ExpressionAttributeValues: {
          ':clientId': clientId,
          ':draft': 'draft',
          ':sent': 'sent',
          ':completed': 'completed',
        },
        ExpressionAttributeNames: {
          '#status': 'status',
        },
      }),
    );

    ExclusiveStartKey = res.LastEvaluatedKey;

    if (res.Items) {
      items.push(...(res.Items || []));
    }
  } while (ExclusiveStartKey);

  return items;
};

export const getEnvelopesForInvestorAndSecondInvestor = async (sub: string) => {
  // make two queries to get envelopes for investor and second investor
  // index: clientId-id-index and secondInvestorId-index

  const [investorEnvelopes, secondInvestorEnvelopes] = await Promise.all([
    ddbDocClient
      .send(
        new QueryCommand({
          TableName: ENVELOPES_TABLE as string,
          IndexName: `clientId-id-index`,
          KeyConditionExpression: `clientId = :id`,
          ExpressionAttributeValues: {
            ':id': sub,
          },
        }),
      )
      .then((res) => res.Items || []),
    ddbDocClient
      .send(
        new QueryCommand({
          TableName: ENVELOPES_TABLE as string,
          IndexName: `secondInvestorId-id-index`,
          KeyConditionExpression: `secondInvestorId = :id`,
          ExpressionAttributeValues: {
            ':id': sub,
          },
        }),
      )
      .then((res) => res.Items || []),
  ]);

  return [...investorEnvelopes, ...secondInvestorEnvelopes];
};
