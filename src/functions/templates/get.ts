import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { AWS_REGION, STORAGE_BUCKET, TEMPLATES_TABLE } from '../../../libs/config';

const s3Bucket = new S3Client({
  region: AWS_REGION,
});

const getAllTemplates = async (firmId: string) => {
  const items: unknown[] = [];
  let ExclusiveStartKey;
  do {
    const response = await ddbDocClient.send(
      new QueryCommand({
        TableName: TEMPLATES_TABLE as string,
        KeyConditionExpression: 'firmId = :firmId',
        ExpressionAttributeValues: {
          ':firmId': firmId,
        },
        ExclusiveStartKey,
      }),
    );

    ExclusiveStartKey = response.LastEvaluatedKey;

    if (response.Items?.length) {
      console.log('Got response from query', response.Items.length);
      items.push(
        ...response.Items.map((item) => ({
          ...item,
          updatedAt: item.updatedAt || item.createdAt,
        })),
      );
    }
  } while (ExclusiveStartKey);

  return items;
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const templateId = event.pathParameters?.templateId;
  const firmIdPath = event.pathParameters?.firmId;

  const isPublic = event.path.includes('public');
  if (isPublic && !firmIdPath) {
    return sendError(400, { error: 'firmId is required for public templates' });
  }

  const firmId = reqUser?.firmId || firmIdPath;

  let items;
  try {
    if (templateId) {
      const promises: Promise<any>[] = [
        ddbDocClient.send(
          new GetCommand({
            TableName: TEMPLATES_TABLE as string,
            Key: { firmId: firmId, id: templateId },
          }),
        ),
      ];

      if (!isPublic) {
        promises.push(
          s3Bucket
            .send(
              new GetObjectCommand({
                Bucket: STORAGE_BUCKET as string,
                Key: `firms/${firmId}/templates/${templateId}.json`,
              }),
            )
            .then((res) => res.Body?.transformToString('utf-8'))
            .catch((err) => {
              console.error(`Could not fetch fields and dsFieldMapping for ${templateId}`, err);
              return JSON.stringify({});
            }),
        );
      }
      const [response, extraFields] = await Promise.all(promises);

      items = response['Item'];

      if (!items) {
        return sendError(404, { error: 'Template does not exist' });
      }

      if (extraFields) {
        const { pdfFormSchema: pdfFormSchemaS3, ...rest } = JSON.parse(extraFields);
        items.pdfFormSchema = {
          ...items.pdfFormSchema,
          ...pdfFormSchemaS3,
        };
        items = { ...items, ...rest };
      }
    } else {
      const templates = await getAllTemplates(firmId!);

      items = templates.sort((a: any, b: any) => {
        return a.updatedAt < b.updatedAt ? 1 : -1;
      });

      console.log('returning %d templates for firmId = %s', items.length, firmId);
    }
  } catch (e) {
    console.error('Error while retrieving templates', e);
    return sendError(500, { error: 'Unable to retrieve templates' });
  }
  return formatJSONResponse(items, event);
};
