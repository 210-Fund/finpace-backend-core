import { getConnection } from './auth';

export const getSalesforceClient = async ({ email, token, fields, firmId, role, sub }) => {
  console.log(`Getting Salesforce ClientV2 for ${email}...`);

  if (!fields || !Object.keys(fields).length) {
    console.error('User has no mapped fields for Salesforce');
    throw {
      code: 'no-mapped-fields',
      message: 'No mapped fields found for Salesforce. Please map some in the CRM Field Mapper in the Integrations tab.',
    };
  }

  try {
    const conn = await getConnection({ firmId, role, sub, token });

    if (!conn) {
      console.error('Could not establish connection');
      return {};
    }

    console.log('Got salesforce connection');

    const [Lead, Contact] = await Promise.all([
      conn
        .sobject('Lead')
        .find({ Email: email })
        .execute((err, records) => {
          if (err) {
            console.error('Error finding lead', err);
            return [];
          }

          return records;
        }),
      conn
        .sobject('Contact')
        .find({ Email: email })
        .execute((err, records) => {
          if (err) {
            console.error(err);
            return [];
          }

          return records;
        }),
    ]);

    if (Lead.length === 0 && Contact.length === 0) {
      console.log('No lead and contact found');
      return {};
    }

    console.log('Got a valid response from salesforce');
    console.log('Lead', Lead);
    console.log('Contact', Contact);

    // TODO: handle multiple leads/contacts with same emailId, throw 409, just like wealthbox.
    const salesforceObj = {
      Lead: Lead[0],
      Contact: Contact[0],
    };

    const entries = Object.entries(fields);
    const contact = {};
    for (const [bitsy, salesforce] of entries) {
      const [type, field] = salesforce.split('.');

      contact[bitsy] = salesforceObj[type] ? salesforceObj[type][field] : '';
    }

    return contact;
  } catch (err) {
    if (err.errorCode === 'API_DISABLED_FOR_ORG') {
      throw {
        code: 401,
        message: err.message,
      };
    }
    console.error('Error getting Salesforce client v2: %o', err);
    throw new Error('Something went wrong, if the problem persists contact Finpace');
  }
};

const upsert = async (conn, type, clientObject, email) => {
  const old = (
    await conn
      .sobject(type)
      .find({ Email: email })
      .execute((err, records) => {
        if (err) {
          console.error(err);
          return [];
        }

        return records;
      })
  )[0];

  let result;
  if (old) {
    result = await conn.sobject(type).update({
      ...clientObject,
      Id: old.Id,
    });
  } else {
    result = await conn.sobject(type).insert(clientObject);
  }

  if (!result.success) {
    throw new Error(`Failed to upsert Salesforce ${type}`);
  }

  console.log(`Successfully updated Salesforce ${type}`);
};

export const upsertSalesforceClient = async ({ client, fields, firmId, role, sub, token }) => {
  console.log('Upserting client to Salesforce...');

  if (!fields || !Object.keys(fields).length) {
    console.error('User has no mapped fields for Salesforce');
    throw {
      code: 'no-mapped-fields',
      message: 'No mapped fields found for Salesforce. Please map some in the CRM Field Mapper in the Integrations tab.',
    };
  }

  try {
    const entries = Object.entries(fields);
    const salesforceFinalPayload = {};
    for (const [bitsy, salesforce] of entries) {
      const [type, field] = salesforce.split('.');
      const trimmedBitsy = bitsy.replace(/^(finpace__)/, '');
      const val = client[bitsy] || client.custom?.[bitsy] || client[trimmedBitsy] || client.custom?.[trimmedBitsy];

      if (!val) {
        continue;
      }
      salesforceFinalPayload[type] = salesforceFinalPayload[type] || {};
      salesforceFinalPayload[type][field] = val;
    }

    const conn = await getConnection({ firmId, role, sub, token });

    if (!conn) {
      console.error('Could not establish connection');
      return {};
    }

    await Promise.all(Object.keys(salesforceFinalPayload).map((key) => upsert(conn, key, salesforceFinalPayload[key], client.email)));

    return {};
  } catch (err) {
    console.error(err);
    if (err.errorCode === 'REQUIRED_FIELD_MISSING' || err.code === 'API_DISABLED_FOR_ORG') {
      throw {
        code: 400,
        message: err.message,
      };
    }
    throw new Error('Something went wrong, if the problem persists contact Finpace');
  }
};

export const getSalesforceFields = async ({ token, firmId, role, sub }) => {
  console.log('Getting Salesforce fields...');
  try {
    const conn = await getConnection({ firmId, role, sub, token });

    if (!conn) {
      console.error('Could not establish connection');
      throw {
        code: 401,
        message: 'Could not establish connection, please retry or re-configure the integration',
      };
    }

    console.error('Got salesforce connection');
    const [lead, contact] = await Promise.all([
      conn
        .sobject('Lead')
        .describe()
        .catch((err) => {
          console.error('Could not get lead object', err);
        }),
      conn
        .sobject('Contact')
        .describe()
        .catch((err) => {
          console.error('Could not get Contact object', err);
        }),
    ]);

    return {
      Lead: lead?.fields?.map((f) => ({
        label: f.label,
        name: f.name,
        type: f.type,
        updateable: f.updateable,
      })),
      Contact: contact?.fields?.map((f) => ({
        label: f.label,
        name: f.name,
        type: f.type,
        updateable: f.updateable,
      })),
    };
  } catch (err) {
    if (err.name === 'invalid_grant') {
      console.error(`Error with salesforce authentication for ${firmId}`, err);
      throw {
        code: 401,
        message: err.message,
      };
    }

    console.error('Error getting Salesforce fields: %o', err);
    throw err;
  }
};
