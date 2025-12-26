import axios from 'axios';
import { apiBase, apiKey } from '../_config';
import { findAllByEmail } from './getIdByEmail';

// https://documenter.getpostman.com/view/7873823/SVzxXyzn

const convertDateToUSFormat = (date) => {
  if (!date) {
    return null;
  }
  const [year, month, day] = date.split('-');
  return `${month}/${day}/${year}`;
};

export const redtailGetContactInfo = (contactID, userKey, type = '', name = '') => {
  const endpoint = `${apiBase}/contacts/${contactID}/${type}`;

  const authorizationString = apiKey + ':' + userKey;
  const authorizationEncoded = Buffer.from(authorizationString).toString('base64');

  // TODO: introduce pagination
  return axios({
    method: 'GET',
    url: endpoint,
    headers: {
      Authorization: 'Userkeyauth ' + authorizationEncoded,
    },
  })
    .then((r) => r.data[name || type])
    .catch((err) => {
      console.error(`error getting ${type}`, err);
      return null;
    });
};

const genderMap = {
  1: 'male',
  2: 'female',
  3: 'unknown',
  4: 'non-binary',
};

const maritalStatusMap = {
  1: 'single',
  2: 'life partner',
  3: 'married',
  4: 'separated',
  5: 'divorced',
  6: 'widowed',
  7: 'unknown',
};

const idsMap = {
  1: 'driversLicense',
  2: 'permanentResidentCard',
  3: 'passport',
  4: 'military',
  5: 'other',
};

const mapContactToFinpace = ({ contact, udfs, employments, personalProfile, tax, prefessionalContacts, fields }: any) => {
  // 1 Home, 2 Work, 3 Mailing, 4 Other
  const homeAddress = contact['addresses']?.find((a) => a.address_type === 1);
  const mailingAddress = contact['addresses']?.find((a) => a.address_type === 3);

  const udfFields = {};

  const entries: [string, string][] = Object.entries(fields || {});
  for (const [finpace, redtail] of entries) {
    if (redtail.startsWith('custom__')) {
      const [id] = redtail.replace('custom__', '').split('_');
      const val = udfs?.find((u) => `${u.contact_udf_field_id}` === id)?.field_value;
      if (val) {
        udfFields[finpace] = val;
      }
    }
  }

  return {
    redtailContactId: contact['id'],
    type: contact['type']?.toLowerCase(),
    firstName: contact['first_name'],
    middleInitial: contact['middle_name'],
    lastName: contact['last_name'],
    name: contact['full_name'],
    preferredName: contact['nickname'],
    ssn: contact['tax_id'],
    dateOfBirth: convertDateToUSFormat(contact['dob']),
    sex: genderMap[contact['gender_id']] || 'unknown',
    maritalStatus: maritalStatusMap[contact['marital_status_id']] || '',
    marriageDate: convertDateToUSFormat(contact['marital_date']),
    occupation: contact['job_title'] || employments?.[0]?.occupation,
    employerName: contact['employer'],
    annualIncome: employments?.[0]?.gai,
    // designation: 'Engineer', // TODO: designation vs occupation

    dependents: contact['family']?.members
      ?.filter((m) => m.relationship > 1)
      .map((m) => ({
        name: m.full_name,
        relationship: m.relationship_name?.toLowerCase() || 'other',
        // TODO: fetch entire contact for fields like address, phone, email
      })),

    importantInfo: contact['important_information'],

    // suitability
    objective: contact['sam']?.objective,
    timeHorizon: contact['sam']?.time_horizon_description,
    riskTolerance: contact['sam']?.risk_tolerance_description,
    fundsExperience: contact['sam']?.experience_funds,
    stocksExperience: contact['sam']?.experience_stocks,
    partnershipsExperience: contact['sam']?.experience_partnerships,
    otherExperience: contact['sam']?.experience_other,

    // team
    attorneyName: prefessionalContacts?.find((c) => c.profession === 'Attorney')?.professional_name,
    cpaName: prefessionalContacts?.find((c) => c.profession === 'CPA')?.professional_name,
    insuranceBrokerName: prefessionalContacts?.find((c) => c.profession === 'Insurance')?.professional_name,
    trustedContactName: prefessionalContacts?.find((c) => c.profession === 'Other')?.professional_name,

    // sample id from redtail
    // {
    //   "id": 1,
    //   "contact_id": 74,
    //   "country": null,
    //   "identification_type_id": 3,
    //   "identification_type": "Passport",
    //   "number": "132123121",
    //   "state": "DE",
    //   "issue_date": "2023-08-01",
    //   "expiration_date": "2023-08-30",
    //   "deleted": false,
    //   "created_at": "2023-08-15T05:37:24.000Z",
    //   "updated_at": "2023-08-15T05:37:24.000Z"
    // }
    ids: contact.identifications?.map((id) => ({
      type: idsMap[id.identification_type_id],
      number: id.number,
      issuer: id.state,
      issueDate: convertDateToUSFormat(id.issue_date),
      expirationDate: convertDateToUSFormat(id.expiration_date),
    })),

    // tax

    // "tax_agi": "123.0",
    // "tax_estimate": "123.0",
    // "is_tax_return_confirmed": true,
    // "tax_return_year": "2023",
    // "tax_bracket": 12,
    federalTaxBracket: tax?.tax_bracket,

    // personal info
    // "enw_assets": "2113123.0",
    // "enw_liabilities": "1231231.0",
    // "enw_assets_nonliquid": "1231112.0",

    assets: personalProfile?.enw_assets,
    liabilities: personalProfile?.enw_liabilities,
    netWorth: personalProfile?.enw_assets - personalProfile?.enw_liabilities,
    liquidNetWorth: personalProfile?.enw_assets - personalProfile?.enw_assets_nonliquid - personalProfile?.enw_liabilities,

    address: `${homeAddress?.street_address || ''} ${homeAddress?.secondary_address || ''}`.trim(),
    city: homeAddress?.city || '',
    state: homeAddress?.state || '',
    zipCode: homeAddress?.zip || '',
    country: homeAddress?.country || 'US',
    mailingAddress: `${mailingAddress?.street_address || ''} ${mailingAddress?.secondary_address || ''}`.trim(),
    mailingCity: mailingAddress?.city || '',
    mailingState: mailingAddress?.state || '',
    mailingZipCode: mailingAddress?.zip || '',
    mailingCountry: mailingAddress?.country || 'US',

    // 1 Home, 2 Work, 3 Mobile
    homePhoneNumber: contact['phones']?.find((p) => p.phone_type === 1)?.number,
    workPhoneNumber: contact['phones']?.find((p) => p.phone_type === 2)?.number,
    phoneNumber: contact['phones']?.find((p) => p.phone_type === 3)?.number,

    // 1 Home, 2 Work, 3 Other
    homeEmail: contact['emails']?.find((e) => e.email_type === 1)?.address,
    workEmail: contact['emails']?.find((e) => e.email_type === 2)?.address,
    otherEmail: contact['emails']?.find((e) => e.email_type === 3)?.address,

    ...udfFields,

    // 1 Facebook, 2 Twitter, 3 LinkedIn, 4 Flickr, 5 YouTube, 6 Google+, 7 Pinterest, 8 MySpace, 9 FourSquare, 10 Other, 11 Skype, 12 Instagram
    socialMedia: {
      facebook: contact['social_medias']?.find((s) => s.social_media_type === 1)?.address,
      twitter: contact['social_medias']?.find((s) => s.social_media_type === 2)?.address,
      linkedin: contact['social_medias']?.find((s) => s.social_media_type === 3)?.address,
      instagram: contact['social_medias']?.find((s) => s.social_media_type === 12)?.address,
      youtube: contact['social_medias']?.find((s) => s.social_media_type === 5)?.address,
      homeWebsite: contact['urls']?.find((u) => u.url_type === 1)?.address,
      workWebsite: contact['urls']?.find((u) => u.url_type === 2)?.address,
      otherWebsite: contact['urls']?.find((u) => u.url_type === 3)?.address,
    },
    tags: contact['tag_memberships']?.map((t) => t.name),
  };
};

export const redtailGetContactMain = (id, userKey) => {
  const endpoint = `${apiBase}/contacts/${id}`;

  const authorizationString = apiKey + ':' + userKey;
  const authorizationEncoded = Buffer.from(authorizationString).toString('base64');

  return axios({
    method: 'GET',
    url: endpoint,
    headers: {
      Authorization: 'Userkeyauth ' + authorizationEncoded,
      include:
        'addresses,phones,emails,urls,family,family.members,tag_memberships,important_information,social_medias,photos,sam,identifications',
    },
  })
    .then((r) => r.data.contact)
    .catch((err) => {
      console.error('err getting redtail main contact', err);
      throw err;
    });
};

export const getContactLight = async ({ userkey, contactId }) => {
  const [contact, employments, tax, personalProfile, prefessionalContacts] = await Promise.all([
    redtailGetContactMain(contactId, userkey),
    redtailGetContactInfo(contactId, userkey, 'employments', 'contact_employments'),
    redtailGetContactInfo(contactId, userkey, 'tax', 'tax'),
    redtailGetContactInfo(contactId, userkey, 'personal_profile', 'personal_profile'),
    redtailGetContactInfo(contactId, userkey, 'professional_contacts', 'professional_contacts'),
  ]);

  return {
    ...mapContactToFinpace({
      contact,
      employments,
      personalProfile,
      tax,
      prefessionalContacts,
    }),
  };
};

export const getRedtailMasterAccount = async ({ userkey, contactId, fields }) => {
  const [
    contact,
    accounts,
    notes,
    banks,
    udfs,
    // assets,
    // liabilities,
    employments,
    tax,
    personalProfile,
    prefessionalContacts,
  ] = await Promise.all([
    redtailGetContactMain(contactId, userkey),
    redtailGetContactInfo(contactId, userkey, 'accounts'),
    redtailGetContactInfo(contactId, userkey, 'notes'),
    redtailGetContactInfo(contactId, userkey, 'banks', 'contact_banks'),
    redtailGetContactInfo(contactId, userkey, 'udfs', 'contact_udfs'),
    // redtailGetContactInfo(contactId, userkey, 'assets', 'contact_assets'),
    // redtailGetContactInfo(contactId, userkey, 'liabilities', 'contact_liabilities'),
    redtailGetContactInfo(contactId, userkey, 'employments', 'contact_employments'),
    redtailGetContactInfo(contactId, userkey, 'tax', 'tax'),
    redtailGetContactInfo(contactId, userkey, 'personal_profile', 'personal_profile'),
    redtailGetContactInfo(contactId, userkey, 'professional_contacts', 'professional_contacts'),
  ]);

  let secondInvestor;
  const secondInvestorId = contact['family']?.members?.find((m) => m.relationship === 1)?.contact_id;
  if (secondInvestorId) {
    secondInvestor = await getContactLight({
      userkey,
      contactId: secondInvestorId,
    });
  }

  return {
    ...mapContactToFinpace({
      contact,
      udfs,
      employments,
      personalProfile,
      tax,
      prefessionalContacts,
      fields,
    }),
    includeSecondInvestor: !!secondInvestorId,
    secondInvestor,
    accounts,
    notes,
    banks,
    // assets,
    // liabilities,
  };
};

export const findClients = async ({ email, userkey }) => {
  try {
    console.time('findRedtailClients');
    const contacts = await findAllByEmail(email, userkey);
    console.timeEnd('findRedtailClients');
    return contacts;
  } catch (err) {
    console.error('Error getting Redtail clients: %o', err);
    throw new Error('Something went wrong, if the problem persists contact Finpace');
  }
};
