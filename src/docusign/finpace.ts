import { v4 as uuidv4 } from 'uuid';
import { getSignerDetails, getRecipientsFromUiSigners } from './utils';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { AWS_REGION, STORAGE_BUCKET } from '../../libs/config';

const s3 = new S3Client({
  region: AWS_REGION,
});

export const getFieldsAndDsMapping = async (firmId: string, templateId: string) => {
  const json = await s3
    .send(new GetObjectCommand({ Bucket: STORAGE_BUCKET as string, Key: `firms/${firmId}/templates/${templateId}.json` }))
    .then((res) => res.Body?.transformToString('utf-8'))
    .catch((err) => {
      console.error(`Could not fetch fields and dsFieldMapping for ${templateId}`, err);
      return JSON.stringify({});
    });

  const { fields = {}, dsFieldMapping = {}, projectJson = {}, signers = {}, pdfFormSchema = {} } = JSON.parse(json!);

  return { fields, dsFieldMapping, projectJson, signers, pdfFormSchema };
};

export const createFinpaceEnvelope = async (finpaceTemplate: any, payload: any) => {
  const { id } = finpaceTemplate;
  const { firm, preview } = payload;
  // parallelize dsApi and S3 calls
  const { signers: uiSigners } = await getFieldsAndDsMapping(firm.id, id);

  const dsRecipients = getRecipientsFromUiSigners(uiSigners, payload);
  const dbSigners = {};

  for (const cc of dsRecipients.carbonCopies) {
    const signerDetails = getSignerDetails(cc.roleName, payload, id);
    cc.email = signerDetails.email;
    cc.name = signerDetails.name;

    if (!signerDetails.email) {
      continue;
    }

    dbSigners[cc.roleName] = {
      name: cc.name,
      email: cc.email,
      recipientId: cc.recipientId,
      roleName: cc.roleName,
      status: 'sent',
      role: 'cc',
      routingOrder: cc.routingOrder,
    };
  }

  for (const signer of dsRecipients.signers) {
    const signerDetails = getSignerDetails(signer.roleName, payload, id);

    if (!signerDetails.email) {
      continue;
    }

    signer.name = signerDetails.name;
    signer.email = signerDetails.email;
    signer.clientUserId = signerDetails.email;

    dbSigners[signer.roleName] = {
      ...signerDetails,
      status: 'sent',
      role: 'signer',
      recipientId: signer.recipientId,
      roleName: signer.roleName,
      routingOrder: signer.routingOrder,
    };
  }

  return {
    envelope: { status: preview ? 'created' : 'sent', envelopeId: uuidv4() },
    recipients: dbSigners,
  };
};
