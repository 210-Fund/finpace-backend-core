import dayjs from 'dayjs';
import Client from 'ssh2-sftp-client';
import { cloneDeep } from 'lodash';
import { JSONPath } from 'jsonpath-plus';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import gwnMapping from './gwnMapping.json';
import _config from './_config';
import { capitalizeFirstLetter } from '../../../libs/utils';
import type { Beneficiary } from '../../models/Beneficiary';
import { STORAGE_BUCKET, TEMPLATES_TABLE, STAGE } from '../../../libs/config';

const { host, username, password } = _config;

const s3 = new S3Client();

const uploadSftpFileToS3 = async (json: any, path: string) => {
  return s3
    .send(
      new PutObjectCommand({
        Bucket: STORAGE_BUCKET as string,
        Key: `firms/GWN/sftp${path}`,
        Body: json,
        ContentType: 'application/json',
      }),
    )
    .catch((err) => {
      console.error('Unable to upload sftp file to S3', err);
    });
};

const isObject = (data) => {
  return typeof data === 'object' && data !== null;
};

const getPlanType = (templateTitle: string, client: any) => {
  if (templateTitle.includes('MBD IRA')) {
    return client.mbdiraplanType;
  }

  if (templateTitle.includes('MBD 457')) {
    return client.mbd457planType;
  }

  if (templateTitle.includes('MBD 403')) {
    return client.mbd403planType;
  }

  if (templateTitle.includes('Platinum IRA')) {
    return client.platinumiraplanType;
  }

  if (templateTitle.includes('Platinum 457')) {
    return client.platinum457planType;
  }

  if (templateTitle.includes('Platinum 403')) {
    return client.platinum403planType;
  }

  if (templateTitle.includes('Custodial Advantage')) {
    return client.custodialplanType;
  }

  if (templateTitle.includes('MAP Short Kit')) {
    return client.mapplanType;
  }
};

const getDoc = async (firmId: string, templateId: string) => {
  return ddbDocClient
    .send(
      new GetCommand({
        TableName: TEMPLATES_TABLE as string,
        Key: { firmId, id: templateId },
      }),
    )
    .then((res) => res.Item);
};

const getGwnPayload = (json, data) => {
  for (const [key, value] of Object.entries(json)) {
    if (isObject(value)) {
      getGwnPayload(value, data);
    }

    if (Array.isArray(value)) {
      for (const entry of value) {
        getGwnPayload(entry, data);
      }
    }

    if (value && typeof value === 'string' && value.startsWith('$')) {
      let finalVal = JSONPath(value, data, undefined, undefined)[0];
      if (key === 'TaxRate' && finalVal) {
        finalVal = finalVal.replace('%', '');
      }
      json[key] = finalVal !== undefined ? finalVal : null;
    }
  }

  return json;
};

export const execute = async (json): Promise<void> => {
  const { firmId, client: finpaceClient, templateId, formTitle } = json;

  const client = finpaceClient[`${templateId}::0`];

  json.client = {
    ...client,
    ...finpaceClient,
  };

  const sftpClient = new Client();

  try {
    await sftpClient.connect({
      host,
      port: 22,
      username,
      password,
    });

    const date = new Date();
    const dir = STAGE === 'prod' ? 'prod' : 'dev';
    const destPath = `/${dir}/${client.firstName?.trim()}_${client.lastName?.trim()}_${dayjs(date).format(
      'MMDDYYYY',
    )}_${date.getTime()}.json`;

    if (formTitle) {
      console.log('Form Title: %s', formTitle);
      // json.template = { title: formTitle };
    }

    // TODO: not required if form title is present in payload, but since there are hard coded rules on the title, we need to fetch the template[0]
    const template = await getDoc(firmId, templateId);
    json.template = template;

    console.log('Title from db: %s', template?.title);

    const rawPayload = getGwnPayload(cloneDeep(gwnMapping), json);

    // add custom fields
    rawPayload['beneficiaryInfo'] = client.beneficiaries
      ? client.beneficiaries.map((bene: Beneficiary) => {
          return {
            Type: capitalizeFirstLetter(bene.type),
            FirstName: bene.firstName || '',
            MiddleInitial: bene.middleInitial || '',
            LastName: bene.lastName || '',
            SSN: bene.ssn || '',
            DOB: bene.dateOfBirth,
            Address1: bene.address,
            Address2: '',
            City: bene.city,
            State: bene.state,
            Zip: bene.zipCode,
            Zip4: null,
            Allocation: bene.sharePercentage,
            Relationship: bene.relationship,
            OtherEntityName: null,
          };
        })
      : [];

    rawPayload['employmentCitizenship']['EmployerAddress'] = [
      client.employerAddress,
      client.employerCity,
      client.employerState,
      client.zipCode,
    ]
      .filter(Boolean)
      .join(', ');

    rawPayload['employmentCitizenship']['EmployeeStatus'] = capitalizeFirstLetter(
      rawPayload['employmentCitizenship']['EmployeeStatus'] || '',
    );

    if (rawPayload['clientInfo']) {
      rawPayload['clientInfo']['Gender'] = capitalizeFirstLetter(rawPayload['clientInfo']['Gender'] || '');
      rawPayload['clientInfo']['MaritalStatus'] = capitalizeFirstLetter(rawPayload['clientInfo']['MaritalStatus'] || '');
    }

    const funds = finpaceClient.gwn_funds_allocated?.[templateId] || {};
    const { 'Individual Fund Allocation': individualFunds, ...advisoryFunds } = funds;

    const AdvisoryProducts: unknown[] = [];
    for (const [ModelName, allocation] of Object.entries(advisoryFunds)) {
      for (const value of Object.values(allocation as any)) {
        const { id, percentage } = value as any;
        AdvisoryProducts.push({
          AnnualAdvisoryFee: 0,
          ExternalModelID: id,
          ModelName,
          ModelWeight: percentage / 100,
          ModelRisk: null,
        });
      }
    }

    rawPayload['productInfo'] = rawPayload['productInfo'] || {};

    if (AdvisoryProducts.length) {
      rawPayload['productInfo']['AdvisoryProducts'] = AdvisoryProducts;
    }

    if (individualFunds) {
      const holdings: unknown[] = [];

      for (const value of Object.values(individualFunds)) {
        const { id, name, percentage } = value as any;
        holdings.push({
          securityId: null,
          symbol: id,
          securityName: name?.replace(`${id} - `, ''),
          securityLongName: '',
          weight: percentage / 100,
        });
      }

      if (holdings.length) {
        rawPayload['productInfo']['holdings'] = holdings;
      }
    }

    if (!rawPayload.investmentDisclosureForm.AccountTimeHorizon) {
      rawPayload.investmentDisclosureForm.AccountTimeHorizon = client.subtotal_time_horizon;
    }

    if (!rawPayload.investmentDisclosureForm.AccountRiskTolerance) {
      rawPayload.investmentDisclosureForm.AccountRiskTolerance = client.subtotal_risk_tolerance;
    }

    const updatedPlanType = getPlanType(json.template.title, client);
    if (updatedPlanType) {
      rawPayload.clientInfo.AccountType = updatedPlanType.toString();
    }

    const payload = JSON.stringify(rawPayload);

    const result = await Promise.all([sftpClient.put(Buffer.from(payload), destPath), uploadSftpFileToS3(payload, destPath)]);

    console.log(result);
  } catch (err) {
    console.error('Error %o', err);
  } finally {
    await sftpClient.end();
  }
};
