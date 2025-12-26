import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { APIGatewayProxyEventPathParameters, APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { ADVISOR_BLOG_POSTS_TABLE, AWS_REGION, STORAGE_BUCKET } from '../../../../libs/config';
import { sendError, formatJSONResponse } from '../../../../libs/apiGateway';
import { ddbDocClient } from '../../../../libs/ddbDocClient';

const s3 = new S3Client({ region: AWS_REGION });

const getAllNotes = async (advisorId: string) => {
  const items: any[] = [];
  let ExclusiveStartKey;

  do {
    const response = await ddbDocClient.send(
      new QueryCommand({
        TableName: ADVISOR_BLOG_POSTS_TABLE,
        KeyConditionExpression: 'advisorId = :s',
        ExpressionAttributeValues: {
          ':s': advisorId,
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
  const { advisorId, blogId } = event.pathParameters as APIGatewayProxyEventPathParameters;

  try {
    if (blogId) {
      const response = await ddbDocClient.send(
        new GetCommand({
          TableName: ADVISOR_BLOG_POSTS_TABLE,
          Key: {
            advisorId,
            id: blogId,
          },
        }),
      );

      if (!response.Item) {
        return sendError(404, { error: `Item not found` });
      }

      const res = await s3
        .send(
          new GetObjectCommand({
            Bucket: STORAGE_BUCKET,
            Key: `advisors/${advisorId}/blog-posts/${blogId}.html`,
          }),
        )
        .then((res) => res.Body?.transformToString('utf8'));

      return formatJSONResponse({ ...response.Item, body: res }, event);
    }

    const blogPosts = await getAllNotes(advisorId as string);
    return formatJSONResponse(blogPosts, event);
  } catch (err) {
    console.error('Error getting case notes', err);
    return sendError(500, { error: `Unable to get case notes: ${err.message}` });
  }
};
