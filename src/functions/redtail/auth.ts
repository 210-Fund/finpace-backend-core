import axios from 'axios';
import { apiBase, apiKey } from './_config';

export const getUserKey = async (email, password) => {
  const endpoint = apiBase + '/authentication';

  const authorizationString = apiKey + ':' + email + ':' + password;
  const authorizationEncoded = Buffer.from(authorizationString).toString('base64');

  try {
    const parsedBody = await axios({
      method: 'GET',
      url: endpoint,
      headers: {
        Authorization: 'Basic ' + authorizationEncoded,
      },
    });

    if (!parsedBody.data.authenticated_user?.user_key) {
      console.error('Could not get userkey');
      return null;
    }

    return parsedBody.data.authenticated_user.user_key;
  } catch (err) {
    console.error('redtail auth failed', err.response?.data);
    return null;
  }
};
