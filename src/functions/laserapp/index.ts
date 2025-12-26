import { getForms } from './forms';

export const checkAuth = async ({ username, password }) => {
  try {
    await getForms({ username, password });
  } catch (err) {
    console.error('unable to verify username and password with Laser App', err.message);
    throw err;
  }
};
