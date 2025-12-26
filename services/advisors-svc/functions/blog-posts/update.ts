import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { APIGatewayProxyEventPathParameters, APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';
import { AWS_REGION, ADVISOR_BLOG_POSTS_TABLE, STORAGE_BUCKET } from '../../../../libs/config';
import { updateItem } from '../../../../src/libs/updateDynamoDBItem';

const s3 = new S3Client({ region: AWS_REGION });

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { advisorId, blogId } = event.pathParameters as APIGatewayProxyEventPathParameters;

  const blogPost = JSON.parse(event.body as string);
  const { content, ...blogPostDBFields } = blogPost;

  const itemInfo = {
    ...blogPostDBFields,
    updatedAt: new Date().toISOString(),
  };

  try {
    const updatedItem = await updateItem(
      ADVISOR_BLOG_POSTS_TABLE as string,
      {
        advisorId,
        id: blogId,
      },
      ['advisorId', 'id', 'firmId', 'createdAt'],
      itemInfo,
      true,
      {
        statement: `attribute_exists(advisorId) and attribute_exists(id)`,
      },
    );

    if (content) {
      const Key = `advisors/${advisorId}/blog-posts/${blogId}.html`;
      await s3.send(
        new PutObjectCommand({
          Bucket: STORAGE_BUCKET,
          Key,
          Body: content,
          ContentType: 'text/html',
        }),
      );
    }

    return formatJSONResponse({ ...updatedItem, content }, event);
  } catch (e) {
    console.error('Error while updating blog post', e);

    if (e.name === 'ConditionalCheckFailedException') {
      return sendError(404, { error: `Requested item does not exists.` });
    }

    return sendError(500, { error: `Error while updating blog post: ${e.message}` });
  }
};
