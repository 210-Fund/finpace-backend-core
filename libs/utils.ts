import type { APIGatewayProxyEvent } from 'aws-lambda';
import axios from 'axios';
import qs from 'qs';
import jwt from 'jsonwebtoken';
import niceware from 'niceware';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { USER_POOL_ID, COGNITO_CLIENT_ID } from './config';
import { getBaseUrl } from './apiGateway';

export type User = {
  sub: string;
  email: string;
  name: string;
  firstName?: string;
  lastName?: string;
  role: string;
  firmId: string;
  isSuperAdmin: boolean;
  isFirmAdmin: boolean;
  isAdvisor: boolean;
  isClient: boolean;
  userPoolId: string;
};

const verifier = CognitoJwtVerifier.create({
  userPoolId: USER_POOL_ID as string,
  tokenUse: 'id',
  clientId: COGNITO_CLIENT_ID as string,
});

export const sanitizePhoneNumber = (rawNumber: string) => {
  if (!rawNumber) {
    return rawNumber;
  }

  if (!rawNumber.startsWith('+')) {
    // default to US
    return `+1${rawNumber.replace(/[^\d+]/g, '')}`;
  }

  return rawNumber.replace(/[^\d+]/g, '');
};

export const generateStrongPassword = () => {
  const [f, s] = niceware.generatePassphrase(4);
  return `${capitalizeFirstLetter(f)}@${capitalizeFirstLetter(s)}_${Math.ceil(Math.random() * 10)}`;
};

export const removeEmptyKeys = (object) => {
  for (const prop in object) {
    if (prop === null || prop === undefined || prop === '') {
      delete object[prop];
    } else if (Array.isArray(object[prop])) {
      object[prop].forEach((item) => {
        if (typeof item === 'object') {
          removeEmptyKeys(item);
        }
      });
    } else if (typeof object[prop] === 'object') {
      removeEmptyKeys(object[prop]);
    }
  }
};

export const getCognitoUser = async (event: APIGatewayProxyEvent): Promise<User> => {
  try {
    const encodedUser = event.headers['Authorization']?.split('Bearer ')[1] || event.headers['authorization']?.split('Bearer ')[1];
    const userClaims = await verifier.verify(encodedUser as string);
    console.log('Token is valid. Payload:', userClaims);
    // change all custom:key to key
    Object.keys(userClaims).forEach((key) => {
      if (key.includes('custom:')) {
        const newKey = key.split('custom:')[1];

        const val = userClaims[key];
        userClaims[newKey] = val;
        delete userClaims[key];
      }
    });

    userClaims.isSuperAdmin = userClaims.role === 'super-admin';
    userClaims.isFirmdmin = userClaims.role === 'firm-admin';
    userClaims.isAdvisor = userClaims.role === 'advisor';
    userClaims.isClient = userClaims.role === 'client';

    userClaims.userPoolId = userClaims.iss?.split('/')[3];

    console.log('User claims %o', userClaims);
    return userClaims as any;
  } catch (err) {
    console.error('Token not valid!', err);
    throw {
      response: {
        status: 401,
        body: {
          message: `Unauthorized: ${err.message}`,
        },
      },
    };
  }
};

export const getUserInfo = async (event: APIGatewayProxyEvent): Promise<User> => {
  const forwardedHost = event?.headers?.['x-forwarded-host'];
  const origin = event?.headers?.origin || forwardedHost;

  console.log('Forwarded host', forwardedHost);
  console.log('Origin', origin);

  let userClaims;
  if (process.env.IS_OFFLINE) {
    console.log('Offline user');
    const encodedUser = event.headers['Authorization']?.split('Bearer ')[1];
    if (!encodedUser) {
      userClaims = {};
    } else {
      userClaims = jwt.decode(encodedUser) as User;
    }
  } else {
    userClaims = event.requestContext.authorizer?.claims || {};
  }

  // change all custom:key to key
  Object.keys(userClaims).forEach((key) => {
    if (key.includes('custom:')) {
      const newKey = key.split('custom:')[1];

      const val = userClaims[key];
      userClaims[newKey] = val;
      // delete userClaims[key];
    }
  });

  userClaims.isSuperAdmin = userClaims.role === 'super-admin';
  userClaims.isFirmAdmin = userClaims.role === 'firm-admin';
  userClaims.isAdvisor = userClaims.role === 'advisor';
  userClaims.isClient = userClaims.role === 'client';

  userClaims.userPoolId = userClaims.iss?.split('/')[3];

  return userClaims;
};

export const convertDateToMilitary = (date) => {
  if (!date) {
    return;
  }

  const [month, day, year] = date.split('/');

  if (!month || !day || !year) {
    return;
  }

  return `${year}-${month}-${day}`;
};

export const getStateAbbr = (state: string) => {
  if (!state) {
    return '';
  }

  if (state.length === 2) {
    return state;
  }

  const stateAbbrs = {
    Alabama: 'AL',
    Alaska: 'AK',
    'American Samoa': 'AS',
    Arizona: 'AZ',
    Arkansas: 'AR',
    California: 'CA',
    Colorado: 'CO',
    Connecticut: 'CT',
    Delaware: 'DE',
    DC: 'DC',
    'Federated States Of Micronesia': 'FM',
    Florida: 'FL',
    Georgia: 'GA',
    Guam: 'GU',
    Hawaii: 'HI',
    Idaho: 'ID',
    Illinois: 'IL',
    Indiana: 'IN',
    Iowa: 'IA',
    Kansas: 'KS',
    Kentucky: 'KY',
    Louisiana: 'LA',
    Maine: 'ME',
    'Marshall Islands': 'MH',
    Maryland: 'MD',
    Massachusetts: 'MA',
    Michigan: 'MI',
    Minnesota: 'MN',
    Mississippi: 'MS',
    Missouri: 'MO',
    Montana: 'MT',
    Nebraska: 'NE',
    Nevada: 'NV',
    'New Hampshire': 'NH',
    'New Jersey': 'NJ',
    'New Mexico': 'NM',
    'New York': 'NY',
    'North Carolina': 'NC',
    'North Dakota': 'ND',
    'Northern Mariana Islands': 'MP',
    Ohio: 'OH',
    Oklahoma: 'OK',
    Oregon: 'OR',
    Palau: 'PW',
    Pennsylvania: 'PA',
    'Puerto Rico': 'PR',
    'Rhode Island': 'RI',
    'South Carolina': 'SC',
    'South Dakota': 'SD',
    Tennessee: 'TN',
    Texas: 'TX',
    Utah: 'UT',
    Vermont: 'VT',
    'Virgin Islands': 'VI',
    Virginia: 'VA',
    Washington: 'WA',
    'West Virginia': 'WV',
    Wisconsin: 'WI',
    Wyoming: 'WY',
  };

  if (stateAbbrs[state]) {
    return stateAbbrs[state];
  }

  console.log('state abbr not found for state', state);
  return state;
};

export const splitName = (name: string) => {
  const names = name.split(' ');
  if (names.length === 1) {
    return { firstName: names[0] };
  }
  if (names.length === 2) {
    return { firstName: names[0], lastName: names[1] };
  }
  return { firstName: names[0], middleInitial: names[1], lastName: names[2] };
};

export const convertToBool = (input) => {
  let bool;
  switch (input) {
    case false:
    case 'false':
    case 'False':
    case 0:
    case '0':
    case 'No':
      bool = false;
      break;
    case true:
    case 'true':
    case 'True':
    case 1:
    case '1':
    case 'Yes':
      bool = true;
      break;
    default:
      break;
  }
  return bool;
};

export const convertToNum = (input) => {
  let num;
  if (!isNaN(parseFloat(input))) {
    num = parseFloat(input);
  }
  return num;
};

export const capitalizeFirstLetter = (string) => {
  if (!string) {
    return string;
  }

  return string[0].toUpperCase() + string.slice(1);
};

export const deepRemove = (object: any, propsToRemove: string[] = []) => {
  for (const prop in object) {
    if (typeof prop === 'string' && propsToRemove.includes(prop.replace(/_/g, '').toLowerCase())) {
      delete object[prop];
    } else if (typeof object[prop] === 'object') {
      deepRemove(object[prop], propsToRemove);
    }
  }
};

export const isNewIntegrationAllowed = (planId: string, currentIntegrationsCount: number): boolean => {
  if (!planId) {
    return false;
  }

  if (planId === 'enterprise') {
    return true;
  }

  const map = {
    prospect: 1,
    sell: 2,
    protect: 3,
  };

  return currentIntegrationsCount < map[planId];
};

export const smsFeatureAllowed = (planId: string) => {
  if (planId === 'enterprise' || planId === 'protect') {
    return true;
  }

  return false;
};

export const getGoogleAuthProvider = async (code, refreshToken) => {
  const url = 'https://oauth2.googleapis.com/token';
  const clientId = '496390817055-8s5ubca7b1llof8qfrrr1eh5f4s7e0aj.apps.googleusercontent.com';
  const clientSecret = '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';
  let params;
  if (code) {
    params = {
      grant_type: 'authorization_code',
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `${getBaseUrl()}/oauth/callback/google`,
    };
  }

  if (refreshToken) {
    params = {
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    };
  }
  const res = await axios.post(url, qs.stringify(params), {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
  });

  return res.data;
};

export const unsubscribeGoogle = async (newAccessToken, subscriptionId, resourceId) => {
  try {
    const subscriptionsEnpoint = 'https://www.googleapis.com/calendar/v3/channels/stop';
    const params = {
      id: subscriptionId,
      resourceId,
    };
    console.log('params for unsubscribing google', params);
    const res = await axios.post(subscriptionsEnpoint, params, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${newAccessToken}`,
      },
    });
    return res.data;
  } catch (err) {
    console.log('err', err.response?.data);
    throw err.response?.data;
  }
};

export const getOutlookAuthProvider = async (code, refreshToken) => {
  const tokenEndpoint = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
  const clientId = '';
  const clientSecret = '';
  const redirectUri = `${getBaseUrl()}/oauth/callback/outlook`;
  const scope = 'https://graph.microsoft.com/Calendars.ReadWrite';
  const data = refreshToken
    ? {
        grant_type: 'refresh_token',
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        redirect_uri: redirectUri,
      }
    : {
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code: code,
        redirect_uri: redirectUri,
        scope: scope,
      };

  const config = {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
  };

  try {
    const response = await axios.post(tokenEndpoint, qs.stringify(data), config);
    return {
      accessToken: response.data?.access_token,
      refreshToken: response.data?.refresh_token,
    };
  } catch (err) {
    console.error('Failed to get Outlook auth provider.', err);
    throw err;
  }
};

export const getCalendlyAuthProvider = async (code, refreshToken) => {
  const tokenEndpoint = 'https://auth.calendly.com/oauth/token';
  const clientId = '9xZSBkui6mAynvz6Y8iL01V17-VKrRmFFJP_3ZRTb_I';
  const clientSecret = 'Syv1VfQ3L4D9FTZ_3OyKS-VURFXBsnK03sKfM0_cWs8';
  const redirectUri = `${getBaseUrl()}/oauth/callback/calendly`;
  const scope = 'default';
  const data = refreshToken
    ? {
        grant_type: 'refresh_token',
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        redirect_uri: redirectUri,
      }
    : {
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code: code,
        redirect_uri: redirectUri,
        scope: scope,
      };

  const config = {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
  };

  try {
    const response = await axios.post(tokenEndpoint, qs.stringify(data), config);
    return {
      accessToken: response.data?.access_token,
      refreshToken: response.data?.refresh_token,
      organization: response.data?.organization,
      user: response.data?.owner,
    };
  } catch (err) {
    console.error('Failed to get Calendly auth provider.', err);
    throw err;
  }
};

export async function unsubscribeOutlook(subscriptionId: string, accessToken: string) {
  const config = {
    headers: { Authorization: `Bearer ${accessToken}` },
  };

  try {
    await axios.delete(`https://graph.microsoft.com/v1.0/subscriptions/${subscriptionId}`, config);
    console.log('Successfully unsubscribed from Outlook.');
  } catch (err) {
    console.error('Failed to unsubscribe from Outlook.', err);
  }
}
