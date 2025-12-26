import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { v4 as uuidv4 } from 'uuid';
import type { APIGatewayProxyEventPathParameters, APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../libs/utils';
import { sendError, formatJSONResponse } from '../../../../libs/apiGateway';
import { AWS_REGION, ADVISOR_BLOG_POSTS_TABLE, STORAGE_BUCKET } from '../../../../libs/config';
import { ddbDocClient } from '../../../../libs/ddbDocClient';

const s3 = new S3Client({ region: AWS_REGION });

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const { advisorId } = event.pathParameters as APIGatewayProxyEventPathParameters;

  const blogPost = JSON.parse(event.body as string);
  const id = uuidv4();
  const { content, ...blogPostDBFields } = blogPost;
  const itemInfo = {
    ...blogPostDBFields,
    id,
    advisorId,
    firmId,
    createdAt: new Date().toISOString(),
  };

  const Key = `advisors/${advisorId}/blog-posts/${id}.html`;

  if (!content) {
    return sendError(400, { error: 'Missing content' });
  }

  try {
    await Promise.all([
      ddbDocClient.send(
        new PutCommand({
          TableName: ADVISOR_BLOG_POSTS_TABLE,
          Item: itemInfo,
        }),
      ),
      s3.send(
        new PutObjectCommand({
          Bucket: STORAGE_BUCKET,
          Key,
          Body: content,
          ContentType: 'text/html',
        }),
      ),
    ]);

    return formatJSONResponse({ ...itemInfo, content }, event);
  } catch (e) {
    console.error('Error while creating template', e);
    return sendError(500, { error: 'Unable to create template' });
  }
};
