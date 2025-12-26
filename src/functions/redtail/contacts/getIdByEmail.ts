import axios from 'axios';
import { apiBase, apiKey } from '../_config';

export const findAllByEmail = async (email, userkey) => {
  if (!userkey) {
    throw {
      message: 'No userkey provided',
      code: 401,
    };
  }

  const endpoint = `${apiBase}/contacts/search?email=${email}`;

  const authorizationString = apiKey + ':' + userkey;
  const authorizationEncoded = Buffer.from(authorizationString).toString('base64');

  try {
    const res = await axios({
      method: 'GET',
      url: endpoint,
      headers: {
        Authorization: 'Userkeyauth ' + authorizationEncoded,
      },
    });

    const { contacts, meta } = res.data;
    console.log('meta', meta);

    return contacts.map((c) => ({
      id: c.id,
      name: `${c.first_name || ''} ${c.middle_name || ''} ${c.last_name || ''}`,
      email,
    }));
  } catch (error) {
    console.log('error data', error.response.data);
    console.log('error status', error.response.status);

    throw {
      message: error.response.data,
      code: error.response.status,
    };
  }
};
