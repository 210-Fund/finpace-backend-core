import { STAGE } from '../../../libs/config';
import { v4 as uuidv4 } from 'uuid';

const secrets = {
  prod: '8P35W7XWx0CE2NtA',
  dev: 'Hxgx4ieKtxZQQhpw',
};

const appKeys = {
  prod: '7LLzI1tACUzvYeGbnHhniLxodmOf5RoG',
  dev: 'YDMFGwwAdLh7Ah1qeUN9iBEnA8oXTbr9',
};

export const secret = secrets[STAGE];
export const appKey = appKeys[STAGE];

const urls = {
  prod: 'https://api.schwabapi.com/as-integration/accounts/v2',
  dev: 'https://sandbox.schwabapi.com/as-integration/accounts/v2',
};

export const url = urls[STAGE];

const authUrls = {
  prod: 'https://api.schwabapi.com',
  dev: 'https://sandbox.schwabapi.com',
};

export const oauthBaseUrl = authUrls[STAGE];

// OAuth configuration
export const oauthConfig = {
  clientId: appKey,
  clientSecret: secret,
  redirectUri: STAGE === 'prod' ? 'https://api.finpace.app/oauth/callback/schwab' : 'https://dev.api.finpace.app/oauth/callback/schwab',
  scope: 'openid profile read:accounts write:accounts',
  authorizationUrl: `${oauthBaseUrl}/v1/oauth/authorize`,
  tokenUrl: `${oauthBaseUrl}/v1/oauth/token`,
};

export const exchangeCodeForToken = async (code: string) => {
  try {
    const authHeader = Buffer.from(`${oauthConfig.clientId}:${oauthConfig.clientSecret}`).toString('base64');

    const response = await fetch(oauthConfig.tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${authHeader}`,
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: oauthConfig.redirectUri,
        client_id: oauthConfig.clientId,
      }).toString(),
    });

    if (!response.ok) {
      const err = await response.json();
      console.error('Error exchanging code for token:', response.status, response.statusText, err);
      throw new Error(`HTTP error! Status: ${response.status}`);
    }

    const res = await response.json();
    console.log('Token response:', res);
    return res;
  } catch (error) {
    console.error('Error exchanging code for token:', error);
    throw error;
  }
};

export const getAccessTokenFromRefreshToken = async (refreshToken: string) => {
  try {
    const authHeader = Buffer.from(`${oauthConfig.clientId}:${oauthConfig.clientSecret}`).toString('base64');

    const response = await fetch(oauthConfig.tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${authHeader}`,
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: oauthConfig.clientId,
      }).toString(),
    });

    if (!response.ok) {
      const err = await response.json();
      console.error('!response.ok getAccessTokenFromRefreshToken:', response.status, response.statusText, err);
      throw new Error(`HTTP error! Status: ${response.status}`);
    }

    const res = await response.json();
    return res;
  } catch (error) {
    console.error('Error getAccessTokenFromRefreshToken:', error);
    throw error;
  }
};

export const digitalAccountOpen = async (accessToken: string, data: any) => {
  try {
    const correlationId = uuidv4();

    const response = await fetch(`${url}/account-open-contacts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Schwab-Client-Correlid': correlationId,
        'Schwab-Resource-Version': '1',
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        data: [
          {
            name: {
              firstName: 'Chris',
              middleName: 'M',
              lastName: 'Lang',
              suffix: 'Jr',
              alias: 'Mike',
            },
            dateOfBirth: '1988-05-13',
            ssn: '123456789',
            emailAddress: 'test@test.com',
            phoneNumbers: [
              {
                type: 'Home',
                countryCode: '1',
                areaCode: '718',
                prefix: '225',
                lineNumber: '2640',
                isInternational: true,
              },
            ],
            mailingAddressType: 'Home',
            addresses: [
              {
                addressType: 'Home',
                addressLine1: '10822 HARROGATE PLACE',
                addressLine2: 'Unit 412',
                addressLine3: 'West End',
                city: 'Aurora',
                state: 'CO',
                zipCode: '80018',
                country: 'US',
                isInternational: true,
              },
            ],
            employment: {
              status: 'Employed',
              occupation: 'BusinessOwnerOrSelfEmployed',
              occupationOther: 'Comedian',
              employerName: 'Charles Schwab',
              isEmployedBySecurityOrBrokerFirm: true,
              isDirector: true,
              directorDetails: [
                {
                  companyName: 'International Business Machines Corporation',
                  tradingSymbol: 'IBM',
                },
              ],
            },
            isCitizenOfAnotherCountry: true,
            isUsCitizen: true,
            isUsResident: true,
            identification: {
              identificationType: 'Passport',
              identificationNumber: 'K2348485',
              issuedDate: '2022-05-13',
              expiryDate: '2025-05-13',
              country: 'US',
              otherCountry: 'AL',
              countryOfBirth: 'US',
              passportIssuedCountry: 'US',
              driversLicenseIssuedState: 'CO',
              governmentIdIssuedState: 'CO',
            },
          },
        ],
      }),
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({ message: 'Failed to parse error response' }));
      console.error('!response.ok', response.status, response.statusText, err);
      throw new Error(`HTTP error! Status: ${response.status}`);
    }

    return {
      success: true,
      status: response.status,
    };
  } catch (error) {
    console.error('Error making authenticated API call:', error);
    throw error;
  }
};

export const getAccounts = async (accessToken: string, { firstName, lastName }) => {
  try {
    const response = await fetch(`${url}/client-inquiries`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'Schwab-Client-Ids': `firstName=${firstName},lastName=${lastName}`,
        'Schwab-Client-CorrelId': uuidv4(),
        'Schwab-Resource-Version': '1',
      },
    });
    if (!response.ok) {
      const err = await response.json();
      console.error('!response.ok', response.status, response.statusText, err);
      throw new Error(`HTTP error! Status: ${response.status}`);
    }
    const res = await response.json();
    console.log('getAccounts res:', res);
    return res;
  } catch (error) {
    console.error('Error making authenticated API call:', error);
    throw error;
  }
};
