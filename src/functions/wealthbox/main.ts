import axios from 'axios';
import qs from 'qs';
import fixedFields from './fields.json';
import wealthboxConfig from '../wealthbox/config';
import { updateRefreshToken } from '../auth/dao';
import { STAGE } from '../../../libs/config';

const config = wealthboxConfig[STAGE as string];

const baseUrl = 'https://api.crmworkspace.com';

const getAccessTokenFromRefreshToken = async (refreshToken: string, firmId: string, advisorId: string) => {
  const { data } = await axios
    .post(
      'https://app.crmworkspace.com/oauth/token',
      qs.stringify({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }),
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      },
    )
    .catch((error) => {
      if (error.response) {
        console.error('error getting wealthbox integration auth token', error);
        console.error('error statu: wealthbox integration auth token', error.response?.status);
      }
      throw {
        code: error.response?.status || 500,
        message: error.message || 'Internal server error',
      };
    });

  console.log('got response from wealthbox oauth', data);

  await updateRefreshToken({
    refreshToken: data.refresh_token,
    accessToken: data.access_token,
    accessTokenExpiry: (data.created_at + data.expires_in) * 1000,
    firmId,
    advisorId,
    integration: 'wealthbox',
  });

  return data.access_token;
};

const wbGenderMap = {
  Female: 'female',
  Male: 'male',
  'Non-binary': 'non-binary',
  Unknown: 'unknown',
};

// eslint-disable-next-line
const finpaceGenderMap = {
  male: 'Male',
  female: 'Female',
  'non-binary': 'Non-binary',
  unknown: 'Unknown',
};

// Married Single Divorced Widowed Life Partner Seperated Unknown
const wbMaritalStatusMap = {
  Married: 'married',
  Single: 'single',
  Divorced: 'divorced',
  Widowed: 'widowed',
  'Life Partner': 'life-partner',
  Seperated: 'separated',
  Unknown: 'unknown',
};

const wbAddressMap = {
  // Work Home Mobile Vacation Fax Other
  Work: 'work',
  Home: 'home',
  Mobile: 'mobile',
  Vacation: 'vacation',
  Fax: 'fax',
  Other: 'other',
};

// eslint-disable-next-line
const finpaceMaritalStatusMap = {
  married: 'Married',
  single: 'Single',
  divorced: 'Divorced',
  widowed: 'Widowed',
  'life-partner': 'Life Partner',
  separated: 'Seperated',
  unknown: 'Unknown',
};

const convertDateToFinpaceFormat = (date) => {
  if (!date) {
    return date;
  }
  const [year, month, day] = date.split('-');
  return `${month}/${day}/${year}`;
};

const getBitsyContactObject = (fields, wbObject) => {
  const finpaceObject: any = {
    wealthboxContactId: wbObject.id,
    name: wbObject.name || `${wbObject.first_name} ${wbObject.last_name}`,
    firstName: wbObject.first_name,
    lastName: wbObject.last_name,
    middleInitial: wbObject.middle_name,
    preferredName: wbObject.nickname,
    maritalStatus: wbMaritalStatusMap[wbObject.marital_status],
    employerName: wbObject.company_name,
    socialMedia: {
      linkedin: wbObject.linkedin_url,
      twitter: wbObject.twitter_name,
    },
    sex: wbGenderMap[wbObject.gender],
    dateOfBirth: convertDateToFinpaceFormat(wbObject.birth_date),
    tags: wbObject.tags?.map((tag) => tag.name),
    occupation: wbObject.occupation?.name,
    objective: wbObject.investment_objective,
    timeHorizon: wbObject.time_horizon,
    riskTolerance: wbObject.risk_tolerance,
    annualIncome: wbObject.gross_annual_income,
    assets: wbObject.assets,
    liabilities: wbObject.liabilities,
    fundsExperience: wbObject.mutual_fund_experience,
    stocksExperience: wbObject.stocks_and_bonds_experience,
    partnershipsExperience: wbObject.partnerships_experience,
    otherExperience: wbObject.other_investing_experience,
  };

  if (wbObject.drivers_license?.number) {
    finpaceObject.driversLincenseNumber = wbObject.drivers_license?.number;
    finpaceObject.ids = [
      {
        type: 'driversLicense',
        number: wbObject.drivers_license.number,
        issuer: wbObject.drivers_license.state,
        issuedDate: convertDateToFinpaceFormat(wbObject.drivers_license.issued_date),
        expirationDate: convertDateToFinpaceFormat(wbObject.drivers_license.expires_date),
      },
    ];
  }

  if (wbObject.passport_number) {
    finpaceObject.ids = finpaceObject.ids || [];
    finpaceObject.ids.push({
      type: 'passport',
      number: wbObject.passport_number,
    });
  }

  if (wbObject.email_addresses?.length === 1) {
    finpaceObject.email = wbObject.email_addresses[0].address;
  } else if (wbObject.email_addresses?.length > 1) {
    const wbEmail = wbObject.email_addresses.find((email) => email.principal);
    if (wbEmail) {
      finpaceObject.email = wbEmail.address;
      finpaceObject.workEmail = wbObject.email_addresses.find((email) => !email.principal)?.address;
    } else {
      finpaceObject.email = wbObject.email_addresses[0].address;
      finpaceObject.workEmail = wbObject.email_addresses[1].address;
    }
  }

  const wbPhoneNumber = wbObject.phone_numbers?.find((phone) => phone.principal);
  if (wbPhoneNumber) {
    finpaceObject.phoneNumber = wbPhoneNumber.address;
  }

  const wbWorkPhoneNumber = wbObject.phone_numbers?.find((phone) => phone.kind === 'Work');
  const wbHomePhoneNumber = wbObject.phone_numbers?.find((phone) => phone.kind === 'Home');

  if (wbWorkPhoneNumber) {
    finpaceObject.workPhoneNumber = wbWorkPhoneNumber.address;
  }

  if (wbHomePhoneNumber) {
    finpaceObject.homePhoneNumber = wbHomePhoneNumber.address;
  }

  finpaceObject.addresses = wbObject.street_addresses?.map((address) => ({
    address1: `${address.street_line_1 || ''}`.trim(),
    address2: `${address.street_line_2 || ''}`.trim(),
    city: address.city,
    state: address.state,
    zipCode: address.zip_code,
    country: address.country,
    type: wbAddressMap[address.kind] || 'other',
    isMailingAddress: !!address.principal,
  }));

  const entries: [string, string][] = Object.entries(fields);
  for (const [finpace, wealthbox] of entries) {
    if (wealthbox.startsWith('custom__')) {
      const [id] = wealthbox.replace('custom__', '').split('_');
      finpaceObject[finpace] = wbObject['custom_fields']?.find((field) => field.id === Number(id))?.value;
    }
  }

  return finpaceObject;
};

export const getWealthboxClient = async ({ email, accessToken, refreshToken, accessTokenExpiry, fields, contactId, firmId, advisorId }) => {
  console.log(`Getting wealthbox Client for ${email}...`);
  if (!fields || !Object.keys(fields).length) {
    console.error('User has no mapped fields for Wealthbox');
    throw {
      code: 400,
      message: 'No mapped fields found for Wealthbox. Please map some in the CRM Field Mapper in the Integrations tab.',
    };
  }

  // if token is expiring in the next 5 seconds or has already expired, refresh the token
  let freshAccessToken = accessToken;
  if (accessTokenExpiry < Date.now() + 5 * 1000) {
    console.log('access token expired or expiring soon, refreshing token');
    freshAccessToken = await getAccessTokenFromRefreshToken(refreshToken, firmId, advisorId);
  }

  const res = await axios({
    method: 'GET',
    url: `${baseUrl}/v1/contacts/${contactId}`,
    headers: {
      AUTHORIZATION: `Bearer ${freshAccessToken}`,
    },
  }).catch((error) => {
    if (error.response) {
      // The request was made and the server responded with a status code
      // that falls out of the range of 2xx
      console.error('error status', error.response?.status);
      throw {
        code: error.response?.status || 500,
        message: error.message || 'Internal server error',
      };
    }

    throw error;
  });

  const values = res.data;

  console.log('contact %o', values);

  return getBitsyContactObject(fields, values);
};

// http://dev.wealthbox.com/?_gl=1*37br8u*_gcl_au*MTU4NDAwNjEzMy4xNjg3NDI1NjY3#custom-fields-list-all-custom-fields-get
export const getWealthboxFields = async ({ accessToken, accessTokenExpiry, refreshToken, firmId, advisorId }) => {
  // if token is expiring in the next 5 seconds or has already expired, refresh the token
  let freshAccessToken = accessToken;
  if (accessTokenExpiry < Date.now() + 5 * 1000) {
    console.log('access token expired or expiring soon, refreshing token');
    freshAccessToken = await getAccessTokenFromRefreshToken(refreshToken, firmId, advisorId);
  }

  console.log(`Getting wealthbox Custom Fields...`);
  const res = await axios({
    method: 'GET',
    // url: `${baseUrl}/v1/categories/custom_fields`,
    url: `${baseUrl}/v1/categories/custom_fields?document_type=Contact`,
    headers: {
      AUTHORIZATION: `Bearer ${freshAccessToken}`,
    },
  }).catch((error) => {
    if (error.response) {
      // The request was made and the server responded with a status code
      // that falls out of the range of 2xx
      console.error('error status', error.response?.status);
      // throw {
      //   code: error.response?.status || 500,
      //   message: error.message || 'Internal server error',
      // };
      return {
        data: {
          custom_fields: [],
        },
      };
    }

    throw error;
  });

  // sample custom fields
  //   {
  //     "name": "TestField",
  //     "id": 78287,
  //     "document_type": "Contact",
  //     "field_type": "text_field",
  //     "options": []
  //   }

  // sample fixed fields
  // {
  //   "name": "First Name",
  //   "type": "string",
  //   "visible": true,
  //   "optional": true
  // }

  return {
    ...fixedFields,
    ...res.data.custom_fields.reduce((acc, field) => {
      acc[`custom__${field.id}_${field.name}`] = { ...field, visible: true, category: 'custom' };
      return acc;
    }, {}),
  };
};

export const findClients = async ({ email, accessToken, accessTokenExpiry, refreshToken, firmId, advisorId }) => {
  // if token is expiring in the next 5 seconds or has already expired, refresh the token
  let freshAccessToken = accessToken;
  if (accessTokenExpiry < Date.now() + 5 * 1000) {
    console.log('access token expired or expiring soon, refreshing token');
    freshAccessToken = await getAccessTokenFromRefreshToken(refreshToken, firmId, advisorId);
  } else {
    console.log('access token still valid');
  }

  console.log(`FindClients for ${email}...`);

  const res = await axios({
    method: 'GET',
    url: `${baseUrl}/v1/contacts?email=${encodeURIComponent(email)}`,
    headers: {
      AUTHORIZATION: `Bearer ${freshAccessToken}`,
    },
  });

  if (!res.data.contacts?.length) {
    // no contact found.
    console.log('could not find any matching contact in wealthbox');
    return [];
  }

  return res.data.contacts.map((contact) => ({
    id: contact.id,
    name: `${contact.first_name || ''} ${contact.middle_name || ''} ${contact.last_name || ''}`,
    email,
  }));
};
