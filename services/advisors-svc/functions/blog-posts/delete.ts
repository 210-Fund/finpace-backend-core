import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { APIGatewayProxyEventPathParameters, APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { sendError, formatJSONResponse } from '../../../../libs/apiGateway';
import { AWS_REGION, ADVISOR_BLOG_POSTS_TABLE, STORAGE_BUCKET } from '../../../../libs/config';
import { ddbDocClient } from '../../../../libs/ddbDocClient';

const s3 = new S3Client({ region: AWS_REGION });

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { advisorId, blogId } = event.pathParameters as APIGatewayProxyEventPathParameters;

  let deletedNote;
  try {
    const response = await ddbDocClient.send(
      new DeleteCommand({
        TableName: ADVISOR_BLOG_POSTS_TABLE,
        Key: { advisorId, id: blogId },
        ReturnValues: 'ALL_OLD',
      }),
    );
    deletedNote = response.Attributes;

    if (!deletedNote) {
      return sendError(404, { error: 'Item does not exist' });
    }

    await s3.send(
      new DeleteObjectCommand({
        Bucket: STORAGE_BUCKET,
        Key: `advisors/${advisorId}/blog-posts/${blogId}.html`,
      }),
    );

    return formatJSONResponse(deletedNote, event);
  } catch (e) {
    console.error('Error while deleting blog post', e);
    return sendError(500, { error: 'Unable to delete blog post' });
  }
};
