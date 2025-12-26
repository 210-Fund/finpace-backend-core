import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../libs/ddbDocClient';

export interface QueryParamaters {
  tableName: string;
  keyCondition: object;
  indexName?: string;
  filters?: object;
  limit?: number;
  fields?: string[];
}

/**
 * Update item in DynamoDB table
 * @param {string} tableName // Name of the target table
 * @param {object} keyCondition // Object of keys to be queried
 * @param {string} indexName // Optional string containing index being queried
 * @param {object} filters // Object of filters to be applied
 */
export const queryItems = async ({
  tableName,
  keyCondition,
  indexName,
  filters = {},
  limit = 0,
  fields = [],
}: QueryParamaters): Promise<Record<string, unknown>[]> => {
  const lim = limit > 0 ? limit : Number.MAX_SAFE_INTEGER;
  const itemKeys = Object.keys(keyCondition);
  const allKeys = Object.keys({ ...keyCondition, ...filters });

  let ExclusiveStartKey;

  const itemParams = {
    TableName: tableName,
    ExclusiveStartKey,
    KeyConditionExpression: `${itemKeys.map((_, index) => `#field${index} = :value${index}`).join(' and ')}`,
    ExpressionAttributeNames: allKeys.reduce(
      (previousValues, currentValue, index) => ({ ...previousValues, [`#field${index}`]: currentValue }),
      {
        ...fields.reduce((acc, curr) => {
          if (curr.startsWith('#')) {
            return { ...acc, [curr]: curr.substring(1) };
          }

          return acc;
        }, {}),
      },
    ),
    ExpressionAttributeValues: {
      ...allKeys.reduce(
        (previousValues, currentValue, index) => ({
          ...previousValues,
          [`:value${index}`]: keyCondition[currentValue] || filters[currentValue],
        }),
        {},
      ),
    },
    FilterExpression: Object.keys(filters).length
      ? Object.keys(filters)
          .map((key, idx) => `#field${idx + itemKeys.length} = :value${idx + itemKeys.length}`)
          .join(' and ')
      : undefined,
    ScanIndexForward: false,
    ProjectionExpression: fields.length ? fields.join(', ') : undefined,
  };

  if (indexName) {
    itemParams['IndexName'] = indexName;
  }

  const items: Record<string, unknown>[] = [];
  do {
    const response = await ddbDocClient.send(new QueryCommand(itemParams));

    ExclusiveStartKey = response.LastEvaluatedKey;
    itemParams.ExclusiveStartKey = ExclusiveStartKey;

    if (response.Items?.length) {
      console.log(`ExclusiveStartKey`, ExclusiveStartKey);
      console.log(`Got response from query`, response.Items.length);
      items.push(...response.Items);
    }
  } while (ExclusiveStartKey && items.length < lim);

  return items;
};
