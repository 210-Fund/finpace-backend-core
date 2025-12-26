import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { uniqBy } from 'lodash';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { AWS_REGION, STORAGE_BUCKET, TEMPLATES_TABLE } from '../../../libs/config';

const getFields = (fields: any[] = [], res: any[] = []) => {
  for (const field of fields) {
    if (field.input && field.type !== 'fundAllocatorCustomComp') {
      res.push({
        id: field.key,
        key: field.key,
        type: field.type,
        title: field.title,
        label: field.label,
      });
    }

    if (field.columns) {
      getFields(
        field.columns.flatMap((c) => c.components),
        res,
      );
    }

    if (field.components) {
      getFields(field.components, res);
    }
  }

  return res;
};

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
      return JSON.stringify([]);
    });

  const { fields } = JSON.parse(json!);

  return fields;
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser.firmId;

  const { templateId } = event.pathParameters || {};

  if (templateId) {
    const fields = await getFieldsAndDsMapping(firmId, templateId);

    const response = getFields(fields);
    return formatJSONResponse(uniqBy(response, 'id'), event);
  }

  try {
    let ExclusiveStartKey;
    const fieldPromises: Promise<any>[] = [];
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
        fieldPromises.push(...response.Items.map((item) => getFieldsAndDsMapping(firmId, item.id)));
      }
    } while (ExclusiveStartKey);

    const items = await Promise.all(fieldPromises);
    console.log('found %d templates for firmId = %s', items.length, firmId);
    const response = getFields(items.flat().filter((i) => i));
    return formatJSONResponse(uniqBy(response, 'id'), event);
  } catch (e) {
    console.error('Error while retrieving templates fields', e);
    return sendError(500, { error: 'Unable to retrieve templates fields' });
  }
};
