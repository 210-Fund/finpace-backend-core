import type { APIGatewayProxyEvent } from 'aws-lambda';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import jwt from 'jsonwebtoken';
import niceware from 'niceware';
import axios from 'axios';
import { google } from 'googleapis';
import { ADVISOR_INTEGRATIONS_TABLE, COGNITO_CLIENT_ID, USER_POOL_ID } from '../../../libs/config';
import { getBaseUrl } from '../../../libs/apiGateway';
import { updateItem } from '../../../src/libs/updateDynamoDBItem';

const verifier = CognitoJwtVerifier.create({
  userPoolId: USER_POOL_ID as string,
  tokenUse: 'id',
  clientId: COGNITO_CLIENT_ID as string,
});

export const capitalizeFirstLetter = (string) => {
  return string[0].toUpperCase() + string.slice(1);
};

export const generateStrongPassword = () => {
  const [f, s] = niceware.generatePassphrase(4);
  return `${capitalizeFirstLetter(f)}@${capitalizeFirstLetter(s)}_${Math.ceil(Math.random() * 10)}`;
};

export const getCognitoUser = async (event: APIGatewayProxyEvent) => {
  try {
    const encodedUser = event.headers['Authorization']?.split('Bearer ')[1] || event.headers['authorization']?.split('Bearer ')[1];
    const payload = await verifier.verify(encodedUser as string);
    console.log('Token is valid. Payload:', payload);
    return payload;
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

export const getUserInfo = async (event: APIGatewayProxyEvent) => {
  if (process.env.IS_OFFLINE) {
    console.log('Offline user');
    const encodedUser = event.headers['Authorization']?.split('Bearer ')[1];
    return jwt.decode(encodedUser as string);
  }

  const userClaims = event.requestContext.authorizer?.claims;
  return userClaims;
};

export function getDisclosureName(key: string) {
  if (!key) return;
  return key.split('/')[3];
}

export async function refreshAccessToken(refreshToken, advisorId) {
  const tokenEndpoint = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
  const clientId = '82387f2a-efdc-4e5c-b998-45ad1232cf2b';
  const clientSecret = 'zKn8Q~TW5irDkwtL2KE3Fy2GpcNdVWMGyhlm6dcn';
  const redirectUri = `${getBaseUrl()}/oauth/callback/outlook`;
  let newAccessToken;
  let newRefreshToken;

  try {
    let retryCount = 0;
    let success = false;

    while (retryCount < 3 && !success) {
      try {
        const response = await axios.post(
          tokenEndpoint,
          {
            grant_type: 'refresh_token',
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
            refresh_token: refreshToken,
          },
          {
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
            },
          },
        );

        newAccessToken = response.data.access_token;
        newRefreshToken = response.data.refresh_token;
        success = true;
      } catch (error) {
        console.error('Error refreshing access token:', error.response);
        retryCount++;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  } catch (error) {
    console.error('Max retry limit reached:', error.message);
  }

  if (newRefreshToken) {
    await updateItem(
      ADVISOR_INTEGRATIONS_TABLE as string,
      {
        advisorId,
        id: 'outlook',
      },
      [],
      { refreshToken: newRefreshToken },
      true,
      {
        statement: `attribute_exists(advisorId) and attribute_exists(id)`,
      },
    );
  }

  return newAccessToken;
}

export async function getGoogleAuthProvider(refreshToken) {
  const oauth2Client = new google.auth.OAuth2(
    '496390817055-8s5ubca7b1llof8qfrrr1eh5f4s7e0aj.apps.googleusercontent.com',
    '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',
    `${getBaseUrl()}/oauth/callback/google`,
  );

  oauth2Client.setCredentials({ refresh_token: refreshToken });

  return oauth2Client;
}

export const CALENDAR_EVENT_TYPES = {
  EVENT_CREATED: 'Calendar Event - Created',
  EVENT_UPDATED: 'Calendar Event - Updated',
};
