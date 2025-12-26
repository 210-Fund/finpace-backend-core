import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ADVISOR_INTEGRATIONS_TABLE, FIRM_INTEGRATIONS_TABLE } from '../../../libs/config';
import { ddbClient } from '../../../libs/ddbClient';
import { digitalAccountOpen, getAccessTokenFromRefreshToken, getAccounts } from './oauth';

export const pushToSchwab = async ({ firmId, accessToken, refreshToken, accessTokenExpiry, advisorId, integrationOwner, client }) => {
  const table = integrationOwner === 'advisor' ? ADVISOR_INTEGRATIONS_TABLE : FIRM_INTEGRATIONS_TABLE;

  const now = Date.now();
  // 5 minutes before expiry
  const fiveMinutesBeforeExpiry = accessTokenExpiry - 5 * 60 * 1000;
  const isExpired = now > fiveMinutesBeforeExpiry;
  if (isExpired) {
    console.log('Token expired, refreshing...');
    // Refresh the token
    const { access_token: newAccessToken, expires_in } = await getAccessTokenFromRefreshToken(refreshToken);
    accessToken = newAccessToken;
    accessTokenExpiry = now + expires_in * 1000;

    await ddbClient.send(
      new UpdateCommand({
        TableName: table,
        Key: {
          id: 'schwab',
          [integrationOwner === 'advisor' ? 'advisorId' : 'firmId']: integrationOwner === 'advisor' ? advisorId : firmId,
        },
        UpdateExpression: 'SET #at = :at, #ate = :ate',
        ExpressionAttributeNames: {
          '#at': 'accessToken',
          '#ate': 'accessTokenExpiry',
        },
        ExpressionAttributeValues: {
          ':at': accessToken,
          ':ate': accessTokenExpiry,
        },
      }),
    );
    console.log('Token refreshed successfully');
  }

  const schwabRes = await digitalAccountOpen(accessToken, client);
  console.log('Response from Schwab:', schwabRes);
};

export const searchSchwab = async ({ firmId, advisorId, integration, integrationOwner, firstName, lastName }) => {
  const table = integrationOwner === 'advisor' ? ADVISOR_INTEGRATIONS_TABLE : FIRM_INTEGRATIONS_TABLE;

  // eslint-disable-next-line prefer-const
  let { accessToken, refreshToken, accessTokenExpiry } = integration.Item;

  const now = Date.now();
  // 5 minutes before expiry
  const fiveMinutesBeforeExpiry = accessTokenExpiry - 5 * 60 * 1000;
  const isExpired = now > fiveMinutesBeforeExpiry;
  if (isExpired) {
    console.log('Token expired, refreshing...');
    // Refresh the token
    const { access_token: newAccessToken, expires_in } = await getAccessTokenFromRefreshToken(refreshToken);
    accessToken = newAccessToken;
    accessTokenExpiry = now + expires_in * 1000;

    await ddbClient.send(
      new UpdateCommand({
        TableName: table,
        Key: {
          id: 'schwab',
          [integrationOwner === 'advisor' ? 'advisorId' : 'firmId']: integrationOwner === 'advisor' ? advisorId : firmId,
        },
        UpdateExpression: 'SET #at = :at, #ate = :ate',
        ExpressionAttributeNames: {
          '#at': 'accessToken',
          '#ate': 'accessTokenExpiry',
        },
        ExpressionAttributeValues: {
          ':at': accessToken,
          ':ate': accessTokenExpiry,
        },
      }),
    );
    console.log('Token refreshed successfully');
  }

  const searchRes = await getAccounts(accessToken, {
    firstName,
    lastName,
  });

  console.log('Response from Schwab:', searchRes);
  return searchRes;
};
