import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { STORAGE_BUCKET, LIBRARY_TEMPLATES_TABLE } from '../../../libs/config';

const s3Bucket = new S3Client();

const getFieldsAndDsMapping = async (templateId: string) => {
  const json = await s3Bucket
    .send(
      new GetObjectCommand({
        Bucket: STORAGE_BUCKET as string,
        Key: `templates/${templateId}.json`,
      }),
    )
    .then((res) => res.Body?.transformToString('utf-8'))
    .catch(() => {
      console.error(`Could not fetch fields and dsFieldMapping for ${templateId}`);
      return JSON.stringify({});
    });

  return JSON.parse(json!);
};

const uploadFields = async (templateId: string, json: any) => {
  if (!json.fields || !json.dsFieldMapping || !json.projectJson || !json.signers) {
    console.info('UI did not pass fields or dsFieldMapping or projectJson or signers, merging from existing S3 object');
    const { fields, dsFieldMapping, projectJson, signers } = await getFieldsAndDsMapping(templateId);
    json.fields = json.fields || fields;
    json.dsFieldMapping = json.dsFieldMapping || dsFieldMapping;
    json.projectJson = json.projectJson || projectJson;
    json.signers = json.signers || signers;
  }

  return s3Bucket
    .send(
      new PutObjectCommand({
        Bucket: STORAGE_BUCKET as string,
        Key: `templates/${templateId}.json`,
        Body: JSON.stringify(json),
        ContentType: 'application/json',
      }),
    )
    .catch((err) => {
      console.error('Unable to upload template json', err);
    });
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const template = JSON.parse(event.body as string);
  const { templateId } = event.pathParameters!;

  const itemKey = { id: templateId };
  const disallowedAttributes = ['id', 'creator', 'createdAt'];

  let item;
  const { fields, dsFieldMapping, projectJson, signers, ...dbFields } = template;
  try {
    item = await updateItem(LIBRARY_TEMPLATES_TABLE as string, itemKey, disallowedAttributes, dbFields, true, {
      statement: 'attribute_exists(id)',
    });
    if (fields || dsFieldMapping || projectJson || signers) {
      await uploadFields(templateId as string, { fields, dsFieldMapping, projectJson, signers });
    }
  } catch (e) {
    if (e.statusCode === 413) {
      console.error('Size of template is more than the allowed limit.', e);
      return sendError(413, { error: 'Size of template is more than the allowed limit.' });
    }
    console.error('error while updating template', e);
    return sendError(500, { error: `Unable to update template: ${e.message}` });
  }
  return formatJSONResponse({ ...item, fields, dsFieldMapping, projectJson, signers }, event);
};
