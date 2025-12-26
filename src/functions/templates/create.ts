import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { v4 as uuidv4 } from 'uuid';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { STORAGE_BUCKET, TEMPLATES_TABLE } from '../../../libs/config';

const s3Bucket = new S3Client();

const uploadFields = async (firmId: string, templateId: string, json: unknown) => {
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

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const { template } = JSON.parse(event.body as string);
  const firmId = reqUser.firmId;
  const isAdmin = reqUser.isSuperAdmin || reqUser.isFirmAdmin;

  if (!isAdmin) {
    return sendError(403, { error: 'User is not an admin in this Firm' });
  }

  const now = new Date().toISOString();
  const itemInfo = {
    ...template,
    firmId,
    id: uuidv4(),
    creator: reqUser['sub'],
    createdAt: now,
    updatedAt: now,
  };

  const { fields, dsFieldMapping, projectJson, signers, pdfFormSchema, ...dbFields } = itemInfo;
  const { components, ...pdfFormSchemaFields } = pdfFormSchema || {};
  dbFields.pdfFormSchema = { ...pdfFormSchemaFields };

  const itemParams = {
    TableName: TEMPLATES_TABLE as string,
    Item: dbFields,
  };

  try {
    await Promise.all([
      ddbDocClient.send(new PutCommand(itemParams)),
      uploadFields(firmId, itemInfo.id, { fields, dsFieldMapping, projectJson, signers, pdfFormSchema: { components } }),
    ]);
  } catch (e) {
    console.error('Error while creating template', e);
    return sendError(500, { error: 'Unable to create template' });
  }
  return formatJSONResponse(itemInfo, event);
};
