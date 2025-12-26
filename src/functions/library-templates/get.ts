import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { LIBRARY_TEMPLATES_TABLE, STORAGE_BUCKET } from '../../../libs/config';

const s3Bucket = new S3Client();

const getAllTemplates = async () => {
  const items: unknown[] = [];
  let ExclusiveStartKey;

  do {
    const response = await ddbDocClient.send(
      new ScanCommand({
        TableName: LIBRARY_TEMPLATES_TABLE as string,
        FilterExpression: '#status = :status',
        ExpressionAttributeNames: {
          '#status': 'status',
        },
        ExpressionAttributeValues: {
          ':status': 'active',
        },
        ExclusiveStartKey,
      }),
    );

    ExclusiveStartKey = response.LastEvaluatedKey;

    if (response.Items?.length) {
      console.log('Got response from query', response.Items.length);
      items.push(...response.Items);
    }
  } while (ExclusiveStartKey);

  return items;
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const templateId = event.pathParameters?.templateId;

  let items;
  try {
    if (templateId) {
      const response = await ddbDocClient.send(
        new GetCommand({
          TableName: LIBRARY_TEMPLATES_TABLE as string,
          Key: { id: templateId },
        }),
      );

      items = response['Item'];

      if (!items) {
        return sendError(404, { error: 'Template does not exist' });
      }

      const json = await s3Bucket
        .send(
          new GetObjectCommand({
            Bucket: STORAGE_BUCKET as string,
            Key: `templates/${templateId}.json`,
          }),
        )
        .then((res) => res.Body?.transformToString('utf-8'))
        .catch((err) => {
          console.error(`Could not fetch fields and dsFieldMapping for ${templateId}`, err);
          return JSON.stringify({});
        });

      const extraFields = JSON.parse(json!);
      items = { ...items, ...extraFields };
    } else {
      const templates = await getAllTemplates();

      items = templates.sort((a: any, b: any) => {
        return a.createdAt < b.createdAt ? 1 : -1;
      });

      console.log('returning %d templates', items.length);
    }
  } catch (e) {
    console.error('Error while retrieving templates', e);
    return sendError(500, { error: 'Unable to retrieve templates' });
  }
  return formatJSONResponse(items, event);
};
