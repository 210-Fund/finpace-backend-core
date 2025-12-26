import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { LIBRARY_TEMPLATES_TABLE, STORAGE_BUCKET } from '../../../libs/config';

const s3Bucket = new S3Client();

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const templateId = event.pathParameters?.templateId;
  const requestingUserEmail = reqUser['email'];
  const domain = requestingUserEmail.split('@')[1];

  if (domain !== 'finpace.com') {
    return sendError(403, { error: 'User is not a Finpace admin.' });
  }

  let deletedTemplate;
  try {
    const response = await ddbDocClient.send(
      new DeleteCommand({
        TableName: LIBRARY_TEMPLATES_TABLE as string,
        Key: { id: templateId },
        ReturnValues: 'ALL_OLD',
      }),
    );
    deletedTemplate = response.Attributes;

    if (!deletedTemplate) {
      return sendError(404, { error: 'Item does not exist' });
    }

    await s3Bucket
      .send(
        new DeleteObjectCommand({
          Bucket: STORAGE_BUCKET as string,
          Key: `templates/${templateId}.json`,
        }),
      )
      .catch((err) => {
        console.error(`Could not delete fields and dsFieldMapping for ${templateId}`, err);
      });
  } catch (e) {
    console.error('Error while deleting template', e);
    return sendError(500, { error: 'Unable to retrieve templates' });
  }
  return formatJSONResponse(deletedTemplate, event);
};
