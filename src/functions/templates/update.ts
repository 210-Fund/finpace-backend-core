import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../../libs/utils';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { AWS_REGION, TEMPLATES_TABLE, STORAGE_BUCKET } from '../../../libs/config';

const s3Bucket = new S3Client({
  region: AWS_REGION,
});

const getFieldsAndDsMapping = async (firmId: string, templateId: string) => {
  const json = await s3Bucket
    .send(
      new GetObjectCommand({
        Bucket: STORAGE_BUCKET as string,
        Key: `firms/${firmId}/templates/${templateId}.json`,
      }),
    )
    .then((res) => res.Body?.transformToString('utf-8'))
    .catch(() => {
      console.error(`Could not fetch fields and dsFieldMapping for ${templateId}`);
      return JSON.stringify({});
    });

  return JSON.parse(json!);
};

const uploadFields = async (firmId: string, templateId: string, json: any) => {
  if (!json.fields || !json.dsFieldMapping || !json.projectJson || !json.signers || !json.pdfFormSchema) {
    console.info('UI did not pass fields or dsFieldMapping or projectJson or signers, merging from existing S3 object');
    const { fields, dsFieldMapping, projectJson, signers, pdfFormSchema } = await getFieldsAndDsMapping(firmId, templateId);
    json.fields = json.fields || fields;
    json.dsFieldMapping = json.dsFieldMapping || dsFieldMapping;
    json.projectJson = json.projectJson || projectJson;
    json.signers = json.signers || signers;
    json.pdfFormSchema = json.pdfFormSchema || pdfFormSchema;
  }

  return s3Bucket
    .send(
      new PutObjectCommand({
        Bucket: STORAGE_BUCKET as string,
        Key: `firms/${firmId}/templates/${templateId}.json`,
        Body: JSON.stringify(json),
        ContentType: 'application/json',
      }),
    )
    .catch((err) => {
      console.error('Unable to upload template json', err);
    });
};

const deletePdfFormSchema = async (firmId: string, templateId: string) => {
  const json = await getFieldsAndDsMapping(firmId, templateId);
  delete json.pdfFormSchema;
  return s3Bucket
    .send(
      new PutObjectCommand({
        Bucket: STORAGE_BUCKET as string,
        Key: `firms/${firmId}/templates/${templateId}.json`,
        Body: JSON.stringify(json),
        ContentType: 'application/json',
      }),
    )
    .catch((err) => {
      console.error('Unable to delete pdfFormSchema from template json', err);
    });
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const { template } = JSON.parse(event.body as string);
  const { templateId } = event.pathParameters!;
  const isAdmin = reqUser.isSuperAdmin || reqUser.isFirmAdmin;
  const firmId = reqUser.firmId;
  const itemKey = { firmId: firmId, id: templateId };
  const disallowedAttributes = ['id', 'firmId', 'creator', 'createdAt'];

  if (!isAdmin) {
    return sendError(403, { error: 'User is not an admin in this Firm' });
  }

  let item;
  const { fields, dsFieldMapping, projectJson, signers, pdfFormSchema, ...dbFields } = template;
  const { components, ...pdfFormSchemaFields } = pdfFormSchema || {};

  if (Object.keys(pdfFormSchemaFields).length) {
    dbFields.pdfFormSchema = { ...pdfFormSchemaFields };
  } else if (pdfFormSchema === null) {
    dbFields.pdfFormSchema = null;
  }

  dbFields.updatedAt = new Date().toISOString();
  try {
    item = await updateItem(TEMPLATES_TABLE as string, itemKey, disallowedAttributes, dbFields, true);
    if (fields || dsFieldMapping || projectJson || signers || components) {
      const s3Object = { fields, dsFieldMapping, projectJson, signers };

      if (components) {
        s3Object['pdfFormSchema'] = { components };
      }

      await uploadFields(firmId, templateId as string, s3Object);
    }

    if (pdfFormSchema === null) {
      console.info('pdfFormSchema is null, deleting from s3 template json');
      await deletePdfFormSchema(firmId, templateId as string);
    }
  } catch (e) {
    if (e.statusCode === 413) {
      console.error('Size of template is more than the allowed limit.', e);
      return sendError(413, { error: 'Size of template is more than the allowed limit.' });
    }
    console.error('error while updating template', e);
    return sendError(500, { error: `Unable to update template: ${e.message}` });
  }
  return formatJSONResponse(
    {
      ...item,
      fields,
      dsFieldMapping,
      projectJson,
      signers,
      pdfFormSchema,
    },
    event,
  );
};
