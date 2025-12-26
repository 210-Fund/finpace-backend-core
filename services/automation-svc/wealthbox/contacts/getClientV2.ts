import axios from 'axios';
import { set } from 'lodash';

const WBBaseUrl = 'https://api.crmworkspace.com';

export const getAllWealthBoxClients = async (accessToken) => {
  try {
    let page = 1;
    let totalPages;
    let allWealthboxClients = [];

    do {
      const res = await axios({
        method: 'GET',
        url: `${WBBaseUrl}/v1/contacts?page=${page}`,
        headers: {
          AUTHORIZATION: `Bearer ${accessToken}`,
        },
      });
      allWealthboxClients = allWealthboxClients.concat(res.data.contacts);
      if (!totalPages) {
        totalPages = res.data.meta.total_pages;
      }
      page++;
    } while (page <= totalPages);

    return {
      contacts: allWealthboxClients as any[],
    };
  } catch (err) {
    console.error('Error getting wealthbox contacts: %o', err);
    throw new Error(`Error getting welathbox contacts: ${err.message}`);
  }
};

export const getWealthBoxClient = async (accessToken, id) => {
  try {
    const res = await axios({
      method: 'GET',
      url: `${WBBaseUrl}/v1/contacts/${id}`,
      headers: {
        AUTHORIZATION: `Bearer ${accessToken}`,
      },
    });

    const values = res.data;

    return values;
  } catch (err) {
    console.error('error importing single wealthbox client', err);
    throw err;
  }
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

const wbAddressMap = {
  // Work Home Mobile Vacation Fax Other
  Work: 'work',
  Home: 'home',
  Mobile: 'mobile',
  Vacation: 'vacation',
  Fax: 'fax',
  Other: 'other',
};

const finpaceAddressMap = {
  // work home mobile vacation fax other
  work: 'Work',
  home: 'Home',
  mobile: 'Mobile',
  vacation: 'Vacation',
  fax: 'Fax',
  other: 'Other',
};

const convertDateToFinpaceFormat = (date) => {
  if (!date) {
    return date;
  }
  const [year, month, day] = date.split('-');
  return `${month}/${day}/${year}`;
};

const convertDateToWealthboxFormat = (date) => {
  if (!date) {
    return date;
  }
  const [month, day, year] = date.split('/');
  return `${year}-${month}-${day}`;
};

export const getBitsyContactObject = (fields, wbObject) => {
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
    jobTitle: wbObject.job_title,
    objective: wbObject.investment_objective,
    timeHorizon: wbObject.time_horizon,
    riskTolerance: wbObject.risk_tolerance,
    annualIncome: wbObject.gross_annual_income,
    assets: wbObject.assets,
    liabilities: wbObject.liabilities,
    nonLiquidAssets: wbObject.non_liquid_assets,
    federalTaxBracket: wbObject.tax_bracket,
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

  finpaceObject.custom = {
    wbType: wbObject.contact_type,
    importantInformation: wbObject.important_information,
    personalInterests: wbObject.personal_interests,
  };

  const entries: [string, string][] = Object.entries(fields);
  for (const [finpace, wealthbox] of entries) {
    if (wealthbox.startsWith('custom__')) {
      const [id] = wealthbox.replace('custom__', '').split('_');
      finpaceObject[finpace] = wbObject['custom_fields']?.find((field) => field.id === Number(id))?.value;
    }
  }

  return finpaceObject;
};

export const getWealthboxContactObject = (client, fields = {}, wealthboxContact: any = {}) => {
  // const sample = {
  //   anniversary: '',
  //   date_of_death: '',
  //   custom_fields: [],
  //   household: {
  //     id: null,
  //     name: null,
  //     title: 'Head',
  //     members: [],
  //   },
  //   retirement_date: '1951-02-03',
  //   adjusted_gross_income: 111.0,
  //   estimated_taxes: 222.0,
  //   confirmed_by_tax_return: true,
  //   tax_year: 2021,
  //   birth_place: 'birth place',
  //   maiden_name: 'maiden name',

  //   green_card_number: 'gccc',
  //   signed_fee_agreement_date: '1971-01-03',
  //   signed_ips_agreement_date: '',
  //   signed_fp_agreement_date: '',
  //   last_adv_offering_date: '',
  //   initial_crs_offering_date: '',
  //   last_crs_offering_date: '',
  //   last_privacy_offering_date: '',
  // };

  const wbContact: any = {
    first_name: client.firstName || wealthboxContact.first_name,
    last_name: client.lastName || wealthboxContact.last_name,
    middle_name: client.middleInitial || wealthboxContact.middle_name,
    nickname: client.preferredName || wealthboxContact.nickname,
    name: client.name?.trim() || `${client.firstName} ${client.lastName}`.trim() || wealthboxContact.name,
    birth_date: convertDateToWealthboxFormat(client.dateOfBirth) || wealthboxContact.birth_date,
    marital_status: finpaceMaritalStatusMap[client.maritalStatus] || wealthboxContact.marital_status,
    linkedin_url: client.socialMedia?.linkedin || wealthboxContact.linkedin_url,
    twitter_name: client.socialMedia?.twitter || wealthboxContact.twitter_name,
    //
    company_name: client.employerName || wealthboxContact.company_name,
    occupation: {
      name: client.occupation || wealthboxContact.occupation?.name,
    },
    job_title: client.jobTitle || wealthboxContact.job_title,
    gender: finpaceGenderMap[client.sex] || wealthboxContact.gender,
    tags: client.tags?.map((tag) => ({ name: tag })) || wealthboxContact.tags,
    contact_type: client.wbType || wealthboxContact.contact_type || 'Client',
  };

  wbContact.important_information = client.importantInformation || wealthboxContact.important_information;
  wbContact.personal_interests = client.personalInterests || wealthboxContact.personal_interests;

  wbContact.tax_bracket = client.federalTaxBracket || wealthboxContact.tax_bracket;
  wbContact.investment_objective = client.objective || wealthboxContact.investment_objective;
  wbContact.time_horizon = client.timeHorizon || wealthboxContact.time_horizon;
  wbContact.risk_tolerance = client.riskTolerance || wealthboxContact.risk_tolerance;
  wbContact.gross_annual_income = client.annualIncome || wealthboxContact.gross_annual_income;
  wbContact.assets = client.assets || wealthboxContact.assets;
  wbContact.liabilities = client.liabilities || wealthboxContact.liabilities;
  wbContact.non_liquid_assets = client.nonLiquidAssets || wealthboxContact.non_liquid_assets;
  wbContact.mutual_fund_experience = client.fundsExperience || wealthboxContact.mutual_fund_experience;
  wbContact.stocks_and_bonds_experience = client.stocksExperience || wealthboxContact.stocks_and_bonds_experience;
  wbContact.partnerships_experience = client.partnershipsExperience || wealthboxContact.partnerships_experience;
  wbContact.other_investing_experience = client.otherExperience || wealthboxContact.other_investing_experience;

  if (client.ids?.length) {
    const driversLicense = client.ids.find((id) => id.type === 'driversLicense');
    if (driversLicense) {
      wbContact.drivers_license = {
        number: driversLicense.number || wealthboxContact.drivers_license?.number,
        state: driversLicense.issuer || wealthboxContact.drivers_license?.state,
        issued_date: convertDateToWealthboxFormat(driversLicense.issuedDate) || wealthboxContact.drivers_license?.issued_date,
        expires_date: convertDateToWealthboxFormat(driversLicense.expirationDate) || wealthboxContact.drivers_license?.expires_date,
      };
    }

    const passport = client.ids.find((id) => id.type === 'passport');
    if (passport) {
      wbContact.passport_number = passport.number || wealthboxContact.passport_number;
    }
  }

  if (client.addresses?.length) {
    wbContact.street_addresses = wealthboxContact.street_addresses || [];
    for (const address of client.addresses) {
      const wbAddress = wbContact.street_addresses.find((wbAddress) => wbAddress.kind === finpaceAddressMap[address.type]);
      if (wbAddress) {
        wbAddress.street_line_1 = address.address1 || wbAddress.street_line_1;
        wbAddress.street_line_2 = address.address2 || wbAddress.street_line_2;
        wbAddress.city = address.city || wbAddress.city;
        wbAddress.state = address.state || wbAddress.state;
        wbAddress.zip_code = address.zipCode || wbAddress.zip_code;
        wbAddress.principal = address.isMailingAddress || wbAddress.principal;
      } else {
        wbContact.street_addresses.push({
          street_line_1: address.address1,
          street_line_2: address.address2,
          city: address.city,
          state: address.state,
          zip_code: address.zipCode,
          country: address.country,
          kind: finpaceAddressMap[address.type],
          principal: address.isMailingAddress,
        });
      }
    }
  }

  if (wealthboxContact.email_addresses?.length) {
    const emailSame = wealthboxContact.email_addresses.find((email) => email.address.toLowerCase() === client.email.toLowerCase());
    if (emailSame) {
      // do nothing, no need to add wbContact.email_addresses
    } else {
      wbContact.email_addresses = [
        // we are changing the principal to false for all the email addresses
        ...wealthboxContact.email_addresses.map((email) => ({
          ...email,
          principal: false,
        })),
        {
          address: client.email,
          kind: 'Work',
          principal: true,
        },
      ];
    }
  } else {
    wbContact.email_addresses = [
      {
        address: client.email,
        kind: 'Work',
        principal: true,
      },
    ];
  }

  if (client.phoneNumber) {
    if (wealthboxContact.phone_numbers?.length) {
      // remove any special characters from the phone number while comparing
      const phoneNumber = wealthboxContact.phone_numbers.find(
        (phone) => phone.address?.replace(/\D/g, '') === client.phoneNumber.replace(/\D/g, ''),
      );
      if (phoneNumber && phoneNumber.address) {
        // do nothing, no need to add wbContact.phone_numbers
        console.log('phone number already exists');
      } else {
        wbContact.phone_numbers = [
          // we are changing the principal to false for all the phone numbers
          ...wealthboxContact.phone_numbers.map((phone) => ({
            ...phone,
            principal: false,
          })),
          {
            address: client.phoneNumber,
            kind: 'Work',
            principal: true,
          },
        ];
      }
    } else {
      wbContact.phone_numbers = [
        {
          address: client.phoneNumber,
          kind: 'Work',
          principal: true,
        },
      ];
    }
  }

  return wbContact;
};

export const deletemeIamGarbage = (client, fields, contact = {}) => {
  const entries: [string, string][] = Object.entries(fields);

  for (const [bitsy, wealthbox] of entries) {
    // Handle custom fields
    const finpaceDefaultFieldName = bitsy.replace('finpace__', '');
    const value = client[bitsy] || client.custom?.[bitsy] || client[finpaceDefaultFieldName] || client.custom?.[finpaceDefaultFieldName];

    if (wealthbox.startsWith('custom__')) {
      const [id] = wealthbox.replace('custom__', '').split('_');

      // wealthbox expects custom fields in this format
      // "custom_fields": [
      //   {
      //     "id": 1,
      //     "value": "123456789"
      //   }
      // ]
      contact['custom_fields'] = contact['custom_fields'] || [];
      contact['custom_fields'].push({
        id: Number(id),
        value,
      });

      continue;
    }

    set(contact, wealthbox, value);
  }

  console.log('contact %o', contact);

  return contact;
};
