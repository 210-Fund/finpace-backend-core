import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { CopyObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { v4 as uuidv4 } from 'uuid';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import {
  LIBRARY_TEMPLATES_TABLE,
  TEMPLATES_TABLE,
  STORAGE_BUCKET,
  ADVISORS_TABLE,
  EMAIL_TEMPLATES_TABLE,
  AWS_REGION,
} from '../../../libs/config';

const s3 = new S3Client({ region: AWS_REGION });

const addEmailTemplateToAllAdvisors = async (firmId: string, engagement: any) => {
  const advisors = await ddbDocClient
    .send(
      new QueryCommand({
        TableName: ADVISORS_TABLE,
        KeyConditionExpression: 'firmId = :firmId',
        ProjectionExpression: '#id',
        ExpressionAttributeNames: { '#id': 'id' },
        ExpressionAttributeValues: { ':firmId': firmId },
      }),
    )
    .then((res) => res.Items?.map((item) => item.id));

  if (!advisors || advisors.length === 0) {
    console.log('No advisors found for firm', firmId);
    return;
  }

  const current = new Date();

  const { json, emailTemplateId, thumbnailLocation, ...rest } = engagement;

  return Promise.all(
    advisors.map((a) =>
      Promise.all([
        ddbDocClient.send(
          new PutCommand({
            TableName: EMAIL_TEMPLATES_TABLE,
            Item: {
              ...rest,
              emailTemplateId,
              firmId,
              advisorId: a,
              isSystemTemplate: true,
              createdAt: current.toISOString(),
              updatedAt: current.toISOString(),
            },
          }),
        ),
        s3
          .send(
            new PutObjectCommand({
              Bucket: STORAGE_BUCKET,
              Key: `advisors/${a}/email-templates/${emailTemplateId}.json`,
              Body: JSON.stringify(json),
            }),
          )
          .catch((err) => console.error('Error while copying json', err)),
        s3
          .send(
            new CopyObjectCommand({
              Bucket: STORAGE_BUCKET,
              CopySource: `${STORAGE_BUCKET}/${thumbnailLocation}`,
              Key: `public/advisors/${a}/email-templates/${emailTemplateId}/thumbnails`,
            }),
          )
          .catch((err) => console.error('Error while copying thumbnail', err)),
      ]),
    ),
  );
};

const uploadFields = async (templateId: string, json: unknown) => {
  return s3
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

const getTemplateJson = async (templateId: string) => {
  const json = await s3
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

const uploadFirmFields = async (firmId: string, templateId: string, json: any) => {
  return s3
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
  const firmId = reqUser.firmId;
  const template = JSON.parse(event.body as string);
  const requestingUserEmail = reqUser.email;
  const domain = requestingUserEmail.split('@')[1];

  const templateId = event.pathParameters?.templateId;

  if (templateId) {
    // some firm is trying to import this template

    const isAdmin = reqUser.isFirmAdmin;

    if (!isAdmin) {
      return sendError(403, { error: 'User is not an admin in this Firm' });
    }

    const [template, json] = await Promise.all([
      ddbDocClient.send(new GetCommand({ TableName: LIBRARY_TEMPLATES_TABLE as string, Key: { id: templateId } })).then((res) => res.Item),
      getTemplateJson(templateId),
    ]);

    if (!template) {
      return sendError(404, { error: 'Template does not exist' });
    }

    const timestamp = new Date().toISOString();
    const newTemplateId = uuidv4();
    const newTemplate = {
      ...template,
      firmId,
      id: newTemplateId,
      creator: reqUser.sub,
      title: `${template.title} - ${timestamp}`,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    const itemParams = {
      TableName: TEMPLATES_TABLE as string,
      Item: newTemplate,
    };

    const uploadPromises: any[] = [
      ddbDocClient.send(new PutCommand(itemParams)),
      uploadFirmFields(firmId, newTemplateId, {
        fields: json.fields,
        dsFieldMapping: json.dsFieldMapping,
        projectJson: json.projectJson,
        signers: json.signers,
      }),
    ];

    if (json?.engagement) {
      uploadPromises.push(addEmailTemplateToAllAdvisors(firmId, json.engagement));
    }

    try {
      await Promise.all(uploadPromises);
    } catch (e) {
      if (e.statusCode === 413) {
        console.error('Size of template is more than the allowed limit.', e);
        return sendError(413, { error: 'Size of template is more than the allowed limit.' });
      }
      console.error('error while updating template', e);
      return sendError(500, { error: `Unable to update template: ${e.message}` });
    }
    return formatJSONResponse({ ...newTemplate, ...json }, event);
  }

  if (domain !== 'finpace.com') {
    return sendError(403, { error: 'User is not a Finpace admin.' });
  }

  const itemInfo = {
    ...template,
    id: uuidv4(),
    creator: reqUser['sub'],
    createdAt: new Date().toISOString(),
    status: 'active',
  };

  const { fields, dsFieldMapping, projectJson, signers, ...dbFields } = itemInfo;

  const itemParams = {
    TableName: LIBRARY_TEMPLATES_TABLE as string,
    Item: dbFields,
  };

  try {
    await Promise.all([
      ddbDocClient.send(new PutCommand(itemParams)),
      uploadFields(itemInfo.id, { fields, dsFieldMapping, projectJson, signers }),
    ]);
  } catch (e) {
    console.error('Error while creating template', e);
    return sendError(500, { error: 'Unable to create template' });
  }
  return formatJSONResponse(itemInfo, event);
};
