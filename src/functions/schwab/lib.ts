import { STAGE } from '../../../libs/config';
import { getStateAbbr } from '../../../libs/utils';

const stage = STAGE;

export const mapBitsyClientToSchwabClient = (bitsyClient) => {
  // Prepare phone number
  let phoneNumber = bitsyClient.phoneNumber?.replace(/ /g, '').replace(/-/g, '').replace(/\(/g, '').replace(/\)/g, '') || '';
  let phoneNumberCountryCode = '1';
  if (phoneNumber.length === 11) {
    // Phone number has country code
    phoneNumberCountryCode = phoneNumber.slice(0, 1);
    phoneNumber = [phoneNumber.slice(1, 4), phoneNumber.slice(4, 7), phoneNumber.slice(7)];
  } else {
    phoneNumber = [phoneNumber.slice(0, 3), phoneNumber.slice(3, 6), phoneNumber.slice(6)];
  }

  const payload = {
    Contacts: [
      {
        custName: {
          firstName: bitsyClient.firstName?.substring(0, 30) || '',
          lastName: bitsyClient.lastName?.substring(0, 30) || '',
        },
        emailAddress: bitsyClient.email,
        isUSCitizen: bitsyClient.isUSCitizen || true,
        isAnotherCountryCitizen: !bitsyClient.isUSCitizen || false,
        isUSResident: bitsyClient.isUSResident || true,
        // letter407: {
        //   fileContent: '',
        //   fileName: '',
        // },
        addresses: [
          {
            addressType: 'Home',
            street1: bitsyClient.address || bitsyClient.addresses?.[0]?.address1 || '',
            city: bitsyClient.city || bitsyClient.addresses?.[0]?.city || '',
            state: getStateAbbr(bitsyClient.state || bitsyClient.addresses?.[0]?.state || ''),
            zip: bitsyClient.zipCode || bitsyClient.addresses?.[0]?.zipCode || '',
            isInternational: false,
          },
        ],
        phoneNumbers: phoneNumber
          ? [
              {
                phoneNumberType: 'Home',
                countryCode: phoneNumberCountryCode,
                areaCode: phoneNumber[0],
                preFix: phoneNumber[1],
                line: phoneNumber[2],
                isInternational: phoneNumberCountryCode !== '1' ? true : false,
              },
            ]
          : undefined,
        identification: {
          // idType: 'DriversLicense',
          // idNumber: 'K2348485',
          // issueDate: '01/01/1982',
          // expiryDate: '01/01/2023',
          // country: 'IN',
          // countryOfBirth: '',
          // passportIssuedCountry: 'ID',
          // driversLicenseIssuedState: 'CO',
          // govtIdIssuedState: 'I',
          // otherCountry: 'AL',
        },
        employment: {
          status: 'Employed',
          employerName: 'Charles Schwab',
          occupation: 'SalesMarketing',
          occupationOthers: 'advisor',
          isEmployedBySecurityOrBrokerFirm: false,
          isDirector: true,
          directorDetails: [
            {
              tradingSymbol: 'IBM',
              companyName: 'International Business Machines Corporation',
            },
          ],
        },
        accountMailingAddressType: 'Different',
      },
    ],
  };

  return payload;
};

const stageSsoMap = {
  dev: 'https://advisorservices-qa.dev.schwab.tech/Login/Ssov2AuthHandler.ashx?CF=BitsySSO&sanc=F_DAO',
  staging: 'https://advisorservices.schwab.com/Login/Ssov2AuthHandler.ashx?CF=BitsySSO&sanc=F_DAO',
  prod: 'https://advisorservices.schwab.com/Login/Ssov2AuthHandler.ashx?CF=BitsySSO&sanc=F_DAO',
};

const stageEnvMap = {
  dev: 'CERT',
  staging: 'PROD',
  prod: 'PROD',
};

export const getSsoUrl = () => {
  return stageSsoMap[stage];
};

export const getCertName = () => {
  return stageEnvMap[stage];
};
