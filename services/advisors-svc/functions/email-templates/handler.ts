import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { APIGatewayProxyEventPathParameters, APIGatewayProxyHandler, APIGatewayProxyResult, EventBridgeEvent } from 'aws-lambda';
import { getUserInfo } from '../../libs/utils';
import { defaultEmailTemplates } from './default-mjml';
import { encoded } from './thum.json';
import { AWS_REGION, EMAIL_TEMPLATES_TABLE, STORAGE_BUCKET } from '../../../../libs/config';
import { ddbDocClient } from '../../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { updateItem } from '../../../../src/libs/updateDynamoDBItem';
import { sendNotification } from '../../../../libs/pub';

const s3 = new S3Client({ region: AWS_REGION });

export const createHandler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const { advisorId } = event.pathParameters as APIGatewayProxyEventPathParameters;

  const body = JSON.parse(event.body as string);

  const current = new Date();

  const { json, ...rest } = body;

  const itemInfo = {
    ...rest,
    advisorId,
    firmId,
    emailTemplateId: `${current.getTime()}`,
    createdAt: current.toISOString(),
    updatedAt: current.toISOString(),
  };

  const jsonKey = `advisors/${advisorId}/email-templates/${itemInfo.emailTemplateId}.json`;

  const promises = [
    ddbDocClient.send(
      new PutCommand({
        TableName: EMAIL_TEMPLATES_TABLE,
        Item: itemInfo,
      }),
    ),
  ];

  if (json) {
    promises.push(
      s3.send(
        new PutObjectCommand({
          Bucket: STORAGE_BUCKET,
          Key: jsonKey,
          Body: JSON.stringify(json),
          ContentType: 'application/json',
        }),
      ),
    );
  }

  try {
    await Promise.all(promises);

    return formatJSONResponse({ ...itemInfo, json }, event);
  } catch (e) {
    console.error('Error while creating template', e);
    return sendError(500, { error: 'Unable to create template' });
  }
};

export const updateHandler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const { advisorId, id } = event.pathParameters as APIGatewayProxyEventPathParameters;

  const body = JSON.parse(event.body as string);

  const { json, ...rest } = body;

  const current = new Date();

  const itemInfo = {
    ...rest,
    advisorId,
    firmId,
    emailTemplateId: id,
    updatedAt: current.toISOString(),
  };

  const jsonKey = `advisors/${advisorId}/email-templates/${id}.json`;

  const promises = [
    updateItem(EMAIL_TEMPLATES_TABLE, { advisorId, emailTemplateId: id }, ['advisorId', 'emailTemplateId', 'firmId'], itemInfo, true),
  ];

  if (json) {
    promises.push(
      s3.send(
        new PutObjectCommand({
          Bucket: STORAGE_BUCKET,
          Key: jsonKey,
          Body: JSON.stringify(json),
          ContentType: 'application/json',
        }),
      ),
    );
  }

  try {
    const [res] = await Promise.all(promises);
    return formatJSONResponse(res!, event);
  } catch (e) {
    console.error('Error while updating template', e);
    return sendError(500, { error: 'Unable to update template' });
  }
};

export const deleteHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { advisorId, id } = event.pathParameters;

  try {
    const [res] = await Promise.all([
      ddbDocClient.send(
        new DeleteCommand({
          TableName: EMAIL_TEMPLATES_TABLE,
          Key: { advisorId, emailTemplateId: id },
          ReturnValues: 'ALL_OLD',
        }),
      ),
      s3
        .send(
          new DeleteObjectCommand({
            Bucket: STORAGE_BUCKET,
            Key: `advisors/${advisorId}/email-templates/${id}.json`,
          }),
        )
        .catch((err) => console.error('Error while deleting json file', err)),
    ]);

    if (!res.Attributes) {
      return sendError(404, { error: 'Template not found' });
    }

    return formatJSONResponse(res.Attributes, event);
  } catch (e) {
    console.error('Error while deleting template', e);
    return sendError(500, { error: 'Unable to delete template' });
  }
};

export const getHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { advisorId, id } = event.pathParameters;

  if (!id) {
    const { Items } = await ddbDocClient.send(
      new QueryCommand({
        TableName: EMAIL_TEMPLATES_TABLE,
        KeyConditionExpression: 'advisorId = :s',
        ExpressionAttributeValues: {
          ':s': advisorId,
        },
      }),
    );

    return formatJSONResponse(Items!, event);
  }

  try {
    const [db, json] = await Promise.all([
      ddbDocClient.send(
        new GetCommand({
          TableName: EMAIL_TEMPLATES_TABLE,
          Key: { advisorId, emailTemplateId: id },
        }),
      ),
      s3
        .send(
          new GetObjectCommand({
            Bucket: STORAGE_BUCKET,
            Key: `advisors/${advisorId}/email-templates/${id}.json`,
          }),
        )
        .then((res) => res.Body?.transformToString('utf8'))
        .catch(() => ''),
    ]);

    return formatJSONResponse(
      {
        ...(db.Item || {}),
        json: json ? JSON.parse(json) : {},
      },
      event,
    );
  } catch (e) {
    console.error('Error while getting template', e);
    return sendError(500, { error: 'Unable to get template' });
  }
};

const createDefaultEmailTemplate = async (template: any, firmId: string, advisorId: string) => {
  const current = new Date();

  const { json, ...rest } = template;

  const itemInfo = {
    ...rest,
    advisorId,
    firmId,
    createdAt: current.toISOString(),
    updatedAt: current.toISOString(),
  };

  const jsonKey = `advisors/${advisorId}/email-templates/${itemInfo.emailTemplateId}.json`;

  await Promise.all([
    ddbDocClient.send(
      new PutCommand({
        TableName: EMAIL_TEMPLATES_TABLE,
        Item: itemInfo,
      }),
    ),
    s3.send(
      new PutObjectCommand({
        Bucket: STORAGE_BUCKET,
        Key: jsonKey,
        Body: JSON.stringify(json),
        ContentType: 'application/json',
      }),
    ),
    s3.send(
      new PutObjectCommand({
        Bucket: STORAGE_BUCKET,
        Key: `public/advisors/${advisorId}/email-templates/${itemInfo.emailTemplateId}/thumbnails`,
        Body: Buffer.from(encoded, 'base64'),
        ContentType: 'image/jpeg',
      }),
    ),
  ]);

  console.log('Default email template created', itemInfo.emailType);
};

export const createDefaultHandler = async (event: EventBridgeEvent<string, Record<string, any>>) => {
  console.log('create-default-email-templates %o', event);

  const { firmId, advisorId } = event.detail;

  await Promise.all(defaultEmailTemplates.map((template) => createDefaultEmailTemplate(template, firmId, advisorId)));

  console.log('Default email templates created');
};

export const bulkSend = async (event, context): Promise<APIGatewayProxyResult> => {
  console.log('bulkSend', event);
  const reqUser = await getUserInfo(event);
  const { advisorId, id: emailTemplateId } = event.pathParameters;

  if (reqUser['sub'] !== advisorId) {
    return sendError(403, { error: 'Unauthorized: User not allowed to send bulk email.' });
  }

  const { clients, tags, csvPath, emails } = JSON.parse(event.body as string);

  if (!clients?.length && !tags?.length && !csvPath && !emails?.length) {
    return sendError(400, { error: 'No clients, tags, emails or csvPath provided' });
  }

  const payload = {
    advisorId,
    emailTemplateId,
    clients,
    tags,
    firmId: reqUser['custom:firmId'],
    csvPath,
    emails,
    sender: {
      name: reqUser['name'],
      email: reqUser['email'],
    },
    isMultiple: true,
    role: reqUser['custom:role'],
  };

  await sendNotification({
    notificationType: 'Send Email',
    payload,
    sourceFunction: context.functionName,
  });

  return formatJSONResponse(payload, event);
};

export const cloneHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const role = reqUser['custom:role'];

  const { advisorId, id } = event.pathParameters;

  if (role !== 'firm-admin' && role !== 'super-admin') {
    return sendError(403, { error: 'Unauthorized: User not allowed to clone email template.' });
  }

  const { advisors } = JSON.parse(event.body as string);

  if (!advisors?.length) {
    return sendError(400, { error: 'No advisors provided' });
  }

  const filteredAdvisors = advisors.filter((a) => a !== advisorId);

  const { Item } = await ddbDocClient.send(
    new GetCommand({
      TableName: EMAIL_TEMPLATES_TABLE,
      Key: { advisorId, emailTemplateId: id },
    }),
  );

  if (!Item) {
    return sendError(404, { error: 'Template not found' });
  }

  try {
    const current = new Date();
    const attachments = await s3
      .send(
        new ListObjectsV2Command({
          Bucket: STORAGE_BUCKET,
          Prefix: `public/advisors/${advisorId}/email-templates/${id}/attachments/`,
        }),
      )
      .then((res) => res.Contents?.map((attachment) => attachment.Key!) || [])
      .catch(() => []);

    await Promise.all(
      filteredAdvisors.map((a) =>
        Promise.all([
          ddbDocClient.send(
            new PutCommand({
              TableName: EMAIL_TEMPLATES_TABLE,
              Item: {
                ...Item,
                advisorId: a,
                updatedAt: current.toISOString(),
              },
            }),
          ),
          s3
            .send(
              new CopyObjectCommand({
                Bucket: STORAGE_BUCKET,
                CopySource: `${STORAGE_BUCKET}/advisors/${advisorId}/email-templates/${id}.json`,
                Key: `advisors/${a}/email-templates/${id}.json`,
              }),
            )
            .catch((err) => console.error('Error while copying json', err)),
          s3
            .send(
              new CopyObjectCommand({
                Bucket: STORAGE_BUCKET,
                CopySource: `${STORAGE_BUCKET}/public/advisors/${advisorId}/email-templates/${id}/thumbnails`,
                Key: `public/advisors/${a}/email-templates/${id}/thumbnails`,
              }),
            )
            .catch((err) => console.error('Error while copying thumbnail', err)),
          ...attachments.map((attachment) =>
            s3
              .send(
                new CopyObjectCommand({
                  Bucket: STORAGE_BUCKET,
                  CopySource: `${STORAGE_BUCKET}/${attachment}`,
                  Key: attachment.replace(`advisors/${advisorId}`, `advisors/${a}`),
                }),
              )
              .catch((err) => console.error('Error while copying attachment', err)),
          ),
        ]),
      ),
    );

    return formatJSONResponse(filteredAdvisors, event);
  } catch (e) {
    console.error('Error while cloning template', e);
    return sendError(500, { error: 'Unable to clone template' });
  }
};
