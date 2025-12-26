import axios from 'axios';
import { apiBase, apiKey } from '../_config';

const getRedtailUdf = async (userKey) => {
  const endpoint = `${apiBase}/lists/contact_udfs`;

  const authorizationString = apiKey + ':' + userKey;
  const authorizationEncoded = Buffer.from(authorizationString).toString('base64');

  const res = await axios({
    method: 'GET',
    url: endpoint,
    headers: {
      Authorization: 'Userkeyauth ' + authorizationEncoded,
    },
  });

  return res.data.contact_udfs;
};

const getRedtailUdfFields = async ({ userkey }) => {
  try {
    console.time('getRedtailUdfFields');
    const res = await getRedtailUdf(userkey);
    console.timeEnd('getRedtailUdfFields');

    return res.reduce((acc, field) => {
      acc[`custom__${field.id}_${field.name}`] = {
        id: field.id,
        name: field.name,
        type: field.field_type_name,
        constraints: field.list_values?.map((l) => ({ id: l.id, value: l.field_value })),
        visible: true,
        category: 'custom',
      };
      return acc;
    }, {});
  } catch (err) {
    console.error(`Error getting Redtail udf for userkey (${userkey}): %o`, err);
    throw new Error('Something went wrong, if the problem persists contact Finpace');
  }
};

export default getRedtailUdfFields;
