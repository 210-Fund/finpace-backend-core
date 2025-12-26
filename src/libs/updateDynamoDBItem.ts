import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../libs/ddbDocClient';

/**
 * Update item in DynamoDB table
 * @param {string} tableName // Name of the target table
 * @param {object} itemKey // Object containing target item key(s)
 * @param {Array<string>} attributes // Array containing list of allowed/disallowed attributes to update
 * @param {object} item // Object containing updates for target item
 * @param {boolean} disallowAttributes // Boolean determining if attributes should be disallowed, defaults to false
 */
export const updateItem = async (
  tableName: string,
  itemKey: object,
  attributes: Array<string>,
  item: object,
  disallowAttributes = false,
  conditionExpression?: any,
): Promise<Record<string, any>> => {
  const safeItem = disallowAttributes ? removeProtectedFields(item, attributes) : filterAttributes(item, attributes);
  const itemKeys = Object.keys(safeItem);

  if (!itemKeys.length) {
    return {};
  }

  const { Attributes } = await ddbDocClient.send(
    new UpdateCommand({
      TableName: tableName,
      Key: itemKey,
      ReturnValues: 'ALL_NEW',
      ConditionExpression: conditionExpression?.statement || `attribute_exists(firmId)`,
      UpdateExpression: `SET ${itemKeys.map((_, index) => `#f${index} = :v${index}`).join(', ')}`,
      ExpressionAttributeNames: itemKeys.reduce(
        (previousValues, currentValue, index) => ({ ...previousValues, [`#f${index}`]: currentValue }),
        {},
      ),
      ExpressionAttributeValues: {
        ...itemKeys.reduce((previousValues, currentValue, index) => ({ ...previousValues, [`:v${index}`]: safeItem[currentValue] }), {}),
        ...(conditionExpression?.values || {}),
      },
    }),
  );

  return Attributes || {};
};

const filterAttributes = (item: object, keys: Array<string>) => {
  return keys
    .map((key) => (key in item ? { [key]: item[key] } : {}))
    .reduce((previousValues, currentValue) => Object.assign(previousValues, currentValue), {});
};

const removeProtectedFields = (item: object, attributes: Array<string>): object => {
  Object.keys(item).forEach((key) => {
    if (attributes.includes(key)) {
      delete item[key];
    }
  });
  return item;
};
