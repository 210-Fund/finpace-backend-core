import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { STORAGE_BUCKET, TEMPLATES_TABLE } from '../../../libs/config';

const s3Bucket = new S3Client();

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const templateId = event.pathParameters?.templateId;
  const firmId = reqUser.firmId;
  const isAdmin = reqUser.isSuperAdmin || reqUser.isFirmAdmin;
  if (!isAdmin) {
    return sendError(403, { error: 'User is not an admin in this Firm' });
  }

  let deletedTemplate;
  try {
    const response = await ddbDocClient.send(
      new DeleteCommand({
        TableName: TEMPLATES_TABLE as string,
        Key: { firmId: firmId, id: templateId },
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
          Key: `firms/${firmId}/templates/${templateId}.json`,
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
