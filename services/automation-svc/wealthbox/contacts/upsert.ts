import axios from 'axios';
import { getAccessTokenFromRefreshToken } from '../auth';
import { getWealthboxContactObject } from './getClientV2';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { CLIENTS_TABLE } from '../../../../libs/config';
import { ddbClient } from '../../../../libs/ddbClient';

const WBBaseUrl = 'https://api.crmworkspace.com';

export const upsertWealthboxClient = async ({ integration, payload, firmId, advisorId }) => {
  const { fields } = integration;
  // flatten custom object into client object
  const client = {
    ...payload,
    ...payload.custom,
  };

  console.log(`Upserting wealthbox Client for ${client.email}...`);

  let accessToken;

  try {
    accessToken = await getAccessTokenFromRefreshToken(integration, firmId, advisorId);
  } catch (err) {
    console.error('could not get access token', err);
    return {
      code: err.response?.status || 500,
      message: err.response?.data || err.message || 'Internal server error',
    };
  }

  const contactId = client.wealthboxContactId;

  if (contactId) {
    console.log('contactId found, updating the contact');
    let contact;
    try {
      contact = await axios({
        method: 'GET',
        url: `${WBBaseUrl}/v1/contacts/${contactId}`,
        headers: {
          AUTHORIZATION: `Bearer ${accessToken}`,
        },
      });

      const updatedContact = await axios({
        method: 'PUT',
        url: `${WBBaseUrl}/v1/contacts/${contactId}`,
        headers: {
          AUTHORIZATION: `Bearer ${accessToken}`,
        },
        data: getWealthboxContactObject(client, fields, contact.data),
      });

      console.log(`contact updated: ${contactId}`);
      return updatedContact.data;
    } catch (err) {
      if (err.response?.status === 404 || err.response?.status === 422) {
        console.error(`4xx: error from wealthbox while updating contact ${contactId}`, err);
      } else {
        console.error(`other: error from wealthbox while updating contact ${contactId}`, err);
      }

      return {
        code: err.response?.status || 500,
        message: err.response?.data || 'Internal server error',
      };
    }
  }

  const res = await axios({
    method: 'GET',
    url: `${WBBaseUrl}/v1/contacts?email=${encodeURIComponent(client.email)}`,
    headers: {
      AUTHORIZATION: `Bearer ${accessToken}`,
    },
  });

  if (!res.data.contacts?.length) {
    // no contact found.
    console.log('could not find any matching contact in wealthbox, creating a new contact');

    try {
      const newItem = await axios({
        method: 'POST',
        url: `${WBBaseUrl}/v1/contacts`,
        headers: {
          AUTHORIZATION: `Bearer ${accessToken}`,
        },
        data: getWealthboxContactObject(client, fields),
      });

      console.log(`new contact created: ${newItem.data.id}`);

      await ddbClient.send(
        new UpdateCommand({
          TableName: CLIENTS_TABLE,
          Key: {
            firmId,
            id: client.id,
          },
          UpdateExpression: 'SET #wealthboxContactId = :wealthboxContactId',
          ExpressionAttributeNames: {
            '#wealthboxContactId': 'wealthboxContactId',
          },
          ExpressionAttributeValues: {
            ':wealthboxContactId': newItem.data.id,
          },
        }),
      );
      return newItem.data;
    } catch (err) {
      console.error('could not create a new contact', err);
      return {
        code: err.response?.status || 500,
        message: err.response?.data || 'Internal server error',
      };
    }
  }

  console.log('Found the contact in Wealthbox', { contacts: res.data.contacts });

  if (res.data.contacts.length > 1) {
    // TODO: send an email to the user to select the contact
    return {
      code: 409,
      message: `More than 1 contacts found with this email ${client.email}`,
      contacts: res.data.contacts,
    };
  }

  try {
    const updatedItem = await axios({
      method: 'PUT',
      url: `${WBBaseUrl}/v1/contacts/${res.data.contacts[0].id}`,
      headers: {
        AUTHORIZATION: `Bearer ${accessToken}`,
      },
      data: getWealthboxContactObject(client, fields, res.data.contacts[0]),
    });

    console.log(`contact updated: ${res.data.contacts[0].id}`);
    return updatedItem.data;
  } catch (err) {
    console.error('could not update the contact', err);
    return {
      code: err.response?.status || 500,
      message: err.response?.data || 'Internal server error',
    };
  }
};
