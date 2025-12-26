import axios from 'axios';
import { apiBase, apiKey } from '../_config';
import { redtailGetContactInfo, redtailGetContactMain } from '../contacts/getClientV2';
import { convertDateToMilitary } from '../../../../libs/utils';

const createContact = async (userKey, client, contactId) => {
  const endpoint = `${apiBase}/contacts${contactId ? `/${contactId}` : ''}`;

  const authorizationString = apiKey + ':' + userKey;
  const authorizationEncoded = Buffer.from(authorizationString).toString('base64');

  // TODO: introduce pagination
  return axios({
    method: contactId ? 'PUT' : 'POST',
    url: endpoint,
    headers: {
      Authorization: 'Userkeyauth ' + authorizationEncoded,
    },
    data: client,
  })
    .then((res) => {
      console.log(`created redtail contact`, res.data);
      return res.data.contact;
    })
    .catch((err) => {
      console.error(`error creating redtail contact`, err);
      throw err;
    });
};

const addId = async (userKey, contactId, id) => {
  const endpoint = `${apiBase}/contacts/${contactId}/identifications`;

  const authorizationString = apiKey + ':' + userKey;
  const authorizationEncoded = Buffer.from(authorizationString).toString('base64');

  // TODO: introduce pagination
  return axios({
    method: 'POST',
    url: endpoint,
    headers: {
      Authorization: 'Userkeyauth ' + authorizationEncoded,
    },
    data: id,
  })
    .then((res) => {
      console.log(`created identifactions`, res.data);
      return res.data.identifaction;
    })
    .catch((err) => {
      console.error(`error creating redtail ID`, err);
      throw err;
    });
};

const updateId = async (userKey, contactId, identifactionId, id) => {
  const endpoint = `${apiBase}/contacts/${contactId}/identifications/${identifactionId}`;

  const authorizationString = apiKey + ':' + userKey;
  const authorizationEncoded = Buffer.from(authorizationString).toString('base64');

  return axios({
    method: 'PUT',
    url: endpoint,
    headers: {
      Authorization: 'Userkeyauth ' + authorizationEncoded,
    },
    data: id,
  })
    .then((res) => {
      console.log(`updated identifaction`, res.data);
      return res.data.identifaction;
    })
    .catch((err) => {
      console.error(`error updating identifaction`, err);
      throw err;
    });
};

const updateAttribute = async (userKey, contactId, attributeType, attributeTypeRes, attribute, attributeId = null) => {
  console.log(`updating ${attributeType} for contact: ${contactId} and attribute: ${attributeId}`);
  const endpoint = `${apiBase}/contacts/${contactId}/${attributeType}${attributeId ? `/${attributeId}` : ''}`;

  const authorizationString = apiKey + ':' + userKey;
  const authorizationEncoded = Buffer.from(authorizationString).toString('base64');

  return axios({
    method: attributeId ? 'PUT' : 'POST',
    url: endpoint,
    headers: {
      Authorization: 'Userkeyauth ' + authorizationEncoded,
    },
    data: attribute,
  })
    .then((res) => {
      console.log(`updated identifaction`, res.data);
      return res.data[attributeTypeRes];
    })
    .catch((err) => {
      console.error(`error updating identifaction`, err);
      throw err;
    });
};

const updateTax = async (userKey, contactId, tax) => {
  const endpoint = `${apiBase}/contacts/${contactId}/tax`;

  const authorizationString = apiKey + ':' + userKey;
  const authorizationEncoded = Buffer.from(authorizationString).toString('base64');

  return axios({
    method: 'PUT',
    url: endpoint,
    headers: {
      Authorization: 'Userkeyauth ' + authorizationEncoded,
    },
    data: tax,
  })
    .then((res) => {
      console.log(`update tax success`, res.data);
      return res.data.tax;
    })
    .catch((err) => {
      console.error(`error updating tax`, err);
      throw err;
    });
};

const createFamily = async (userKey, family) => {
  const endpoint = `${apiBase}/families`;

  const authorizationString = apiKey + ':' + userKey;
  const authorizationEncoded = Buffer.from(authorizationString).toString('base64');

  return axios({
    method: 'POST',
    url: endpoint,
    headers: {
      Authorization: 'Userkeyauth ' + authorizationEncoded,
    },
    data: family,
  })
    .then((res) => {
      console.log(`create family success`, res.data);
      return res.data.tax;
    })
    .catch((err) => {
      console.error(`error creating family`, err);
      throw err;
    });
};

const reverseGenderMap = {
  male: 1,
  female: 2,
  unknown: 3,
  'non-binary': 4,
};

const reverseMaritalStatusMap = {
  single: 1,
  'life partner': 2,
  married: 3,
  separated: 4,
  divorced: 5,
  widowed: 6,
  unknown: 7,
};

const reverseIdsMap = {
  driversLicense: 1,
  permanentResidentCard: 2,
  passport: 3,
  military: 4,
  other: 5,
};

const reverseRelationshipMap = {
  spouse: 1,
  child: 2,
  grandchild: 3,
  parent: 4,
  sibling: 4,
  other: 4,
};

const samMapping = {
  objective: {
    'Aggressive Growth': 1,
    Income: 2,
    Growth: 3,
    'Safety of Principal': 4,
  },
  timeHorizon: {
    'Short Term': 1,
    Intermediate: 2,
    'Long Term': 3,
  },
  riskTolerance: {
    Low: 1,
    Moderate: 2,
    High: 3,
  },
};

const upsertClient = async ({ userkey, fields, client, contactId }, primary = true) => {
  const redtailFinalPayload: any = {
    type: 'Crm::Contact::Individual',
    source_id: 3,
    status_id: 2,
    category_id: 1,
    first_name: client.firstName,
    middle_name: client.middleInitial,
    last_name: client.lastName,
    tax_id: client.ssn,
    dob: convertDateToMilitary(client.dateOfBirth),
    nickname: client.preferredName,
    gender_id: reverseGenderMap[client.sex] || 3,
    marital_status_id: reverseMaritalStatusMap[client.maritalStatus] || 7,
    marital_date: convertDateToMilitary(client.maritalDate),
    job_title: client.occupation,
    employer: client.employerName,

    sam: {
      objective_id: samMapping.objective[client.objective],
      time_horizon: samMapping.timeHorizon[client.timeHorizon],
      risk_tolerance: samMapping.riskTolerance[client.riskTolerance],
      experience_funds: client.fundsExperience,
      experience_stocks: client.stocksExperience,
      experience_partnerships: client.partnershipsExperience,
      experience_other: client.otherExperience,
    },
  };

  let contact;
  if (!contactId) {
    console.log('Client details not found, creating a new one...');
    if (client.address) {
      const { address, city, state, zipCode } = client;
      redtailFinalPayload.addresses = [
        {
          street_address: address,
          city,
          state,
          zip: zipCode,
          country: 'US',
          address_type: 1,
          is_primary: true,
          is_preferred: true,
        },
      ];
    }

    redtailFinalPayload.addresses = [];
    if (client.isMailingAddressSameAsHomeAddress) {
      redtailFinalPayload.addresses.push({
        street_address: client.address,
        city: client.city,
        state: client.state,
        zip: client.zipCode,
        country: 'US',
        address_type: 3,
        is_primary: false,
        is_preferred: false,
      });
    } else if (client.mailingAddress) {
      const { mailingAddress, mailingCity, mailingState, mailingZipCode } = client;
      redtailFinalPayload.addresses.push({
        street_address: mailingAddress,
        city: mailingCity,
        state: mailingState,
        zip: mailingZipCode,
        country: 'US',
        address_type: 3,
        is_primary: false,
        is_preferred: false,
      });
    }

    redtailFinalPayload.emails = [];
    if (client.email) {
      redtailFinalPayload.emails.push({
        address: client.email,
        email_type: 3, // other email
        is_primary: true,
        is_preferred: true,
      });
    }

    if (client.workEmail) {
      redtailFinalPayload.emails.push({
        address: client.workEmail,
        email_type: 2,
        is_primary: false,
        is_preferred: false,
      });
    }

    if (client.homeEmail) {
      redtailFinalPayload.emails.push({
        address: client.homeEmail,
        email_type: 1,
        is_primary: false,
        is_preferred: false,
      });
    }

    redtailFinalPayload.phones = [];
    if (client.phoneNumber) {
      redtailFinalPayload.phones.push({
        country_code: 1,
        number: client.phoneNumber.replace(/\D/g, ''),
        extension: '',
        phone_type: 3,
        is_preferred: true,
        is_primary: true,
      });
    }

    if (client.workPhoneNumber) {
      redtailFinalPayload.phones.push({
        country_code: 1,
        number: client.workPhoneNumber.replace(/\D/g, ''),
        extension: '',
        phone_type: 2,
        is_preferred: false,
        is_primary: false,
      });
    }

    if (client.homePhoneNumber) {
      redtailFinalPayload.phones.push({
        country_code: 1,
        number: client.homePhoneNumber.replace(/\D/g, ''),
        extension: '',
        phone_type: 1,
        is_preferred: false,
        is_primary: false,
      });
    }

    if (client.socialMedia) {
      const { facebook, twitter, linkedin, instagram, youtube, homeWebsite, workWebsite, otherWebsite } = client.socialMedia;
      redtailFinalPayload.social_medias = [];
      redtailFinalPayload.urls = [];

      if (facebook) {
        redtailFinalPayload.social_medias.push({
          address: facebook,
          social_media_type: 1,
        });
      }

      if (twitter) {
        redtailFinalPayload.social_medias.push({
          address: twitter,
          social_media_type: 2,
        });
      }

      if (linkedin) {
        redtailFinalPayload.social_medias.push({
          address: linkedin,
          social_media_type: 3,
        });
      }

      if (instagram) {
        redtailFinalPayload.social_medias.push({
          address: instagram,
          social_media_type: 12,
        });
      }

      if (youtube) {
        redtailFinalPayload.social_medias.push({
          address: youtube,
          social_media_type: 5,
        });
      }

      if (homeWebsite) {
        redtailFinalPayload.urls.push({
          address: homeWebsite,
          url_type: 1,
        });
      }

      if (workWebsite) {
        redtailFinalPayload.urls.push({
          address: workWebsite,
          url_type: 2,
        });
      }

      if (otherWebsite) {
        redtailFinalPayload.urls.push({
          address: otherWebsite,
          url_type: 3,
        });
      }
    }
    contact = await createContact(userkey, redtailFinalPayload, null);
    // set IDs
    if (client.ids?.length) {
      await Promise.all(
        client.ids
          .filter((id) => id.number && id.type)
          .map((id) => {
            return addId(userkey, contact.id, {
              identification_type_id: reverseIdsMap[id.type],
              number: id.number,
              state: id.issuer,
              issue_date: convertDateToMilitary(id.issueDate),
              expiration_date: convertDateToMilitary(id.expirationDate),
            });
          }),
      );
    }

    // Set Tax
    if (client.federalTaxBracket) {
      await updateTax(userkey, contact.id, {
        tax_bracket: client.federalTaxBracket,
      });
    }

    const entries: [string, string][] = Object.entries(fields || {});
    const udfPromises: any[] = [];
    for (const [finpace, redtail] of entries) {
      if (redtail.startsWith('custom__')) {
        const [id] = redtail.replace('custom__', '').split('_');
        const val = client[finpace];
        if (val) {
          udfPromises.push(
            updateAttribute(userkey, contact.id, 'udfs', 'contact_udf', {
              contact_udf_field_id: id,
              field_value: val,
            }),
          );
        }
      }
    }

    await Promise.all(udfPromises);

    // TODO: Set Tags
    // TODO: Set Notes
    // TODO: Set Professional Contacts, trick here is to create or find exisitng contact and then add it to object
    const family: any = {
      name: `${client.name || client.firstName}'s Family`,
      members: [
        {
          contact_id: contact.id,
          hoh: true,
        },
      ],
    };

    if (client.includeSecondInvestor && client.secondInvestor && primary) {
      const secondInvestor = await upsertClient(
        {
          userkey,
          fields,
          client: client.secondInvestor,
          contactId: null,
        },
        false,
      );

      family.members.push({
        contact_id: secondInvestor.id,
        relationship: 1,
        hoh: false,
      });
    }

    if (client.dependents?.length > 0 && primary) {
      const res = await Promise.all(
        client.dependents.map((dependent) => {
          const { name = '', email, ssn, phoneNumber, address, city, state, zipCode, dateOfBirth, relationship } = dependent;
          const [firstName = '', lastName = ''] = name.split(' ');
          return upsertClient(
            {
              userkey,
              fields,
              client: {
                firstName,
                lastName,
                name,
                email,
                ssn,
                phoneNumber,
                address,
                city,
                state,
                zipCode,
                dateOfBirth,
              },
              contactId: null,
            },
            false,
          ).then((res) => {
            return {
              contact_id: res.id,
              relationship: reverseRelationshipMap[relationship] || 4,
              hoh: false,
            };
          });
        }),
      );

      family.members = family.members.concat(res);
    }

    if (family.members.length > 1) {
      await createFamily(userkey, family);
    }
  } else {
    const [existingContact, existingUdfs] = await Promise.all([
      redtailGetContactMain(contactId, userkey),
      redtailGetContactInfo(contactId, userkey, 'udfs', 'contact_udfs'),
    ]);

    existingContact.addresses = existingContact.addresses || [];
    existingContact.emails = existingContact.emails || [];
    existingContact.phones = existingContact.phones || [];
    existingContact.social_medias = existingContact.social_medias || [];
    existingContact.urls = existingContact.urls || [];

    // address
    const homeAddressIdx = existingContact.addresses.findIndex((addr) => addr.address_type === 1);
    const mailingAddressIdx = existingContact.addresses.findIndex((addr) => addr.address_type === 3);

    if (client.address) {
      if (
        homeAddressIdx === -1 ||
        existingContact.addresses[homeAddressIdx].street_address !== client.address ||
        existingContact.addresses[homeAddressIdx].city !== client.city ||
        existingContact.addresses[homeAddressIdx].state !== client.state ||
        existingContact.addresses[homeAddressIdx].zip !== client.zipCode
      ) {
        await updateAttribute(
          userkey,
          contactId,
          'addresses',
          'address',
          {
            street_address: client.address,
            city: client.city,
            state: client.state,
            zip: client.zipCode,
            country: 'US',
            address_type: 1,
            is_primary: true,
            is_preferred: true,
          },
          existingContact.addresses[homeAddressIdx]?.id,
        );
      }
    }

    if (client.isMailingAddressSameAsHomeAddress && client.address) {
      // TODO: add city state zip check
      await updateAttribute(
        userkey,
        contactId,
        'addresses',
        'address',
        {
          street_address: client.address,
          city: client.city,
          state: client.state,
          zip: client.zipCode,
          country: 'US',
          address_type: 3,
          is_primary: false,
          is_preferred: false,
        },
        existingContact.addresses[mailingAddressIdx]?.id,
      );
    } else if (client.mailingAddress) {
      await updateAttribute(
        userkey,
        contactId,
        'addresses',
        'address',
        {
          street_address: client.mailingAddress,
          city: client.mailingCity,
          state: client.mailingState,
          zip: client.mailingZipCode,
          country: 'US',
          address_type: 3,
          is_primary: false,
          is_preferred: false,
        },
        existingContact.addresses[mailingAddressIdx]?.id,
      );
    }

    // email
    const homeEmailIdx = existingContact.emails.findIndex((email) => email.email_type === 1);
    const workEmailIdx = existingContact.emails.findIndex((email) => email.email_type === 2);
    const otherEmailIdx = existingContact.emails.findIndex((email) => email.email_type === 3);

    if (client.email) {
      if (homeEmailIdx === -1 || existingContact.emails[homeEmailIdx].address !== client.email) {
        await updateAttribute(
          userkey,
          contactId,
          'emails',
          'email',
          {
            address: client.email,
            email_type: 3, // other email
            is_primary: true,
            is_preferred: true,
          },
          existingContact.emails[homeEmailIdx]?.id,
        );
      }
    }

    if (client.workEmail) {
      if (workEmailIdx === -1 || existingContact.emails[workEmailIdx].address !== client.workEmail) {
        await updateAttribute(
          userkey,
          contactId,
          'emails',
          'email',
          {
            address: client.workEmail,
            email_type: 2,
            is_primary: false,
            is_preferred: false,
          },
          existingContact.emails[workEmailIdx]?.id,
        );
      }
    }

    if (client.homeEmail) {
      if (otherEmailIdx === -1 || existingContact.emails[otherEmailIdx].address !== client.homeEmail) {
        await updateAttribute(
          userkey,
          contactId,
          'emails',
          'email',
          {
            address: client.homeEmail,
            email_type: 1,
            is_primary: false,
            is_preferred: false,
          },
          existingContact.emails[otherEmailIdx]?.id,
        );
      }
    }

    // phone
    const homePhoneIdx = existingContact.phones.findIndex((phone) => phone.phone_type === 1);
    const workPhoneIdx = existingContact.phones.findIndex((phone) => phone.phone_type === 2);
    const otherPhoneIdx = existingContact.phones.findIndex((phone) => phone.phone_type === 3);

    if (client.homePhoneNumber) {
      if (homePhoneIdx === -1 || existingContact.phones[homePhoneIdx].number !== client.homePhoneNumber.replace(/\D/g, '')) {
        await updateAttribute(
          userkey,
          contactId,
          'phones',
          'phone',
          {
            country_code: 1,
            number: client.homePhoneNumber.replace(/\D/g, ''),
            extension: '',
            phone_type: 1,
            is_preferred: false,
            is_primary: false,
          },
          existingContact.phones[homePhoneIdx]?.id,
        );
      }
    }

    if (client.workPhoneNumber) {
      if (workPhoneIdx === -1 || existingContact.phones[workPhoneIdx].number !== client.workPhoneNumber.replace(/\D/g, '')) {
        await updateAttribute(
          userkey,
          contactId,
          'phones',
          'phone',
          {
            country_code: 1,
            number: client.workPhoneNumber.replace(/\D/g, ''),
            extension: '',
            phone_type: 2,
            is_preferred: false,
            is_primary: false,
          },
          existingContact.phones[workPhoneIdx]?.id,
        );
      }
    }

    if (client.phoneNumber) {
      if (otherPhoneIdx === -1 || existingContact.phones[otherPhoneIdx].number !== client.phoneNumber.replace(/\D/g, '')) {
        await updateAttribute(
          userkey,
          contactId,
          'phones',
          'phone',
          {
            country_code: 1,
            number: client.phoneNumber.replace(/\D/g, ''),
            extension: '',
            phone_type: 3,
            is_preferred: true,
            is_primary: true,
          },
          existingContact.phones[otherPhoneIdx]?.id,
        );
      }
    }

    // social media
    const facebookIdx = existingContact.social_medias.findIndex((social) => social.social_media_type === 1);
    const twitterIdx = existingContact.social_medias.findIndex((social) => social.social_media_type === 2);
    const linkedinIdx = existingContact.social_medias.findIndex((social) => social.social_media_type === 3);
    const instagramIdx = existingContact.social_medias.findIndex((social) => social.social_media_type === 12);
    const youtubeIdx = existingContact.social_medias.findIndex((social) => social.social_media_type === 5);

    // urls
    const homeWebsiteIdx = existingContact.urls.findIndex((url) => url.url_type === 1);
    const workWebsiteIdx = existingContact.urls.findIndex((url) => url.url_type === 2);
    const otherWebsiteIdx = existingContact.urls.findIndex((url) => url.url_type === 3);

    const { facebook, twitter, linkedin, instagram, youtube, homeWebsite, workWebsite, otherWebsite } = client.socialMedia || {};

    if (facebook) {
      if (facebookIdx === -1 || existingContact.social_medias[facebookIdx].address !== facebook) {
        await updateAttribute(
          userkey,
          contactId,
          'social_medias',
          'social_media',
          {
            address: facebook,
            social_media_type: 1,
          },
          existingContact.social_medias[facebookIdx]?.id,
        );
      }
    }

    if (twitter) {
      if (twitterIdx === -1 || existingContact.social_medias[twitterIdx].address !== twitter) {
        await updateAttribute(
          userkey,
          contactId,
          'social_medias',
          'social_media',
          {
            address: twitter,
            social_media_type: 2,
          },
          existingContact.social_medias[twitterIdx]?.id,
        );
      }
    }

    if (linkedin) {
      if (linkedinIdx === -1 || existingContact.social_medias[linkedinIdx].address !== linkedin) {
        await updateAttribute(
          userkey,
          contactId,
          'social_medias',
          'social_media',
          {
            address: linkedin,
            social_media_type: 3,
          },
          existingContact.social_medias[linkedinIdx]?.id,
        );
      }
    }

    if (instagram) {
      if (instagramIdx === -1 || existingContact.social_medias[instagramIdx].address !== instagram) {
        await updateAttribute(
          userkey,
          contactId,
          'social_medias',
          'social_media',
          {
            address: instagram,
            social_media_type: 12,
          },
          existingContact.social_medias[instagramIdx]?.id,
        );
      }
    }

    if (youtube) {
      if (youtubeIdx === -1 || existingContact.social_medias[youtubeIdx].address !== youtube) {
        await updateAttribute(
          userkey,
          contactId,
          'social_medias',
          'social_media',
          {
            address: youtube,
            social_media_type: 5,
          },
          existingContact.social_medias[youtubeIdx]?.id,
        );
      }
    }

    if (homeWebsite) {
      if (homeWebsiteIdx === -1 || existingContact.urls[homeWebsiteIdx].address !== homeWebsite) {
        await updateAttribute(
          userkey,
          contactId,
          'urls',
          'url',
          {
            address: homeWebsite,
            url_type: 1,
          },
          existingContact.urls[homeWebsiteIdx]?.id,
        );
      }
    }

    if (workWebsite) {
      if (workWebsiteIdx === -1 || existingContact.urls[workWebsiteIdx].address !== workWebsite) {
        await updateAttribute(
          userkey,
          contactId,
          'urls',
          'url',
          {
            address: workWebsite,
            url_type: 2,
          },
          existingContact.urls[workWebsiteIdx]?.id,
        );
      }
    }

    if (otherWebsite) {
      if (otherWebsiteIdx === -1 || existingContact.urls[otherWebsiteIdx].address !== otherWebsite) {
        await updateAttribute(
          userkey,
          contactId,
          'urls',
          'url',
          {
            address: otherWebsite,
            url_type: 3,
          },
          existingContact.urls[otherWebsiteIdx]?.id,
        );
      }
    }

    await createContact(userkey, redtailFinalPayload, contactId);

    if (client.federalTaxBracket) {
      await updateTax(userkey, contactId, {
        tax_bracket: client.federalTaxBracket,
      });
    }

    if (client.ids?.length) {
      const identifactionUpdatePromises: any[] = [];

      for (const id of client.ids) {
        if (!id.number || !id.type) {
          continue;
        }

        const existingId = existingContact.identifactions?.find(
          (existingId) => existingId.identification_type_id === reverseIdsMap[id.type],
        );

        if (existingId) {
          identifactionUpdatePromises.push(
            updateId(userkey, contactId, existingId.id, {
              id: existingId.id,
              identification_type_id: reverseIdsMap[id.type],
              number: id.number,
              state: id.issuer,
              issue_date: convertDateToMilitary(id.issueDate),
              expiration_date: convertDateToMilitary(id.expirationDate),
            }),
          );
        } else {
          identifactionUpdatePromises.push(
            addId(userkey, contactId, {
              identification_type_id: reverseIdsMap[id.type],
              number: id.number,
              state: id.issuer,
              issue_date: convertDateToMilitary(id.issueDate),
              expiration_date: convertDateToMilitary(id.expirationDate),
            }),
          );
        }
      }
      await Promise.all(identifactionUpdatePromises);
    }

    const entries: [string, string][] = Object.entries(fields || {});
    const udfPromises: any[] = [];
    for (const [finpace, redtail] of entries) {
      if (redtail.startsWith('custom__')) {
        const [id] = redtail.replace('custom__', '').split('_');
        const val = client[finpace];
        const existingUdf = existingUdfs.find((udf) => `${udf.contact_udf_field_id}` === id);
        if (val && val !== existingUdf?.field_value) {
          udfPromises.push(
            updateAttribute(
              userkey,
              contactId,
              'udfs',
              'contact_udf',
              {
                contact_udf_field_id: id,
                field_value: val,
              },
              existingUdf?.id,
            ),
          );
        }
      }
    }

    await Promise.all(udfPromises);

    // update second investor
    if (client.includeSecondInvestor && client.secondInvestor && primary) {
      let secondInvestorId = existingContact['family']?.members?.find((m) => m.relationship === 1)?.contact_id;
      if (secondInvestorId) {
        await upsertClient(
          {
            userkey,
            fields,
            client: client.secondInvestor,
            contactId: secondInvestorId,
          },
          false,
        );
      } else {
        const newSecondInvestor = await upsertClient(
          {
            userkey,
            fields,
            client: client.secondInvestor,
            contactId: null,
          },
          false,
        );

        secondInvestorId = newSecondInvestor.id;
      }
    }
  }

  return contact;
};

export default upsertClient;
