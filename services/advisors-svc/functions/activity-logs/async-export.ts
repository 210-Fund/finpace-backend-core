import { EventBridgeEvent } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { PutObjectCommand, S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { stringify } from 'csv-stringify/sync';
import { ddbDocClient } from '../../../../libs/ddbDocClient.ts';
import { AWS_REGION, ACTIVITY_LOGS_TABLE, STORAGE_BUCKET } from '../../../../libs/config.ts';
import { sendNotification } from '../../../../libs/pub.ts';
import { EmailType } from '../../../../libs/types.ts';

const s3 = new S3Client({ region: AWS_REGION });

const getAllActivityLogs = async (advisorId: string) => {
  const items: any[] = [];
  let ExclusiveStartKey;

  do {
    const response = await ddbDocClient.send(
      new QueryCommand({
        TableName: ACTIVITY_LOGS_TABLE,
        IndexName: 'advisorId-id-index',
        KeyConditionExpression: 'advisorId = :s',
        ExpressionAttributeValues: {
          ':s': advisorId,
        },
        ExclusiveStartKey,
        ScanIndexForward: false,
      }),
    );

    ExclusiveStartKey = response.LastEvaluatedKey;

    if (response.Items?.length) {
      items.push(
        ...response.Items.map((item) => ({
          id: new Date(parseInt(item.id)).toISOString(),
          type: item.type,
          description: item.description,
          details: JSON.stringify(item.details),
        })),
      );
    }
  } while (ExclusiveStartKey);

  return items;
};

const getFirmActivityLogs = async (firmId: string) => {
  const items: any[] = [];
  let ExclusiveStartKey;

  do {
    const response = await ddbDocClient.send(
      new QueryCommand({
        TableName: ACTIVITY_LOGS_TABLE,
        KeyConditionExpression: 'firmId = :s',
        ExpressionAttributeValues: {
          ':s': firmId,
        },
        ExclusiveStartKey,
        ScanIndexForward: false,
      }),
    );

    ExclusiveStartKey = response.LastEvaluatedKey;

    if (response.Items?.length) {
      items.push(
        ...response.Items.map((item) => ({
          id: new Date(parseInt(item.id)).toISOString(),
          type: item.type,
          description: item.description,
          details: JSON.stringify(item.details),
        })),
      );
    }
  } while (ExclusiveStartKey);

  return items;
};

export const handler = async (event: EventBridgeEvent<string, Record<string, any>>, context) => {
  const {
    firmId,
    advisorId,
    submittedBy: { name, email },
  } = event.detail;

  const logs = await (advisorId ? getAllActivityLogs(advisorId) : getFirmActivityLogs(firmId));

  const Key = advisorId
    ? `public/firms/${firmId}/export/activity-logs/advisors/${advisorId}/${Date.now()}.csv`
    : `public/firms/${firmId}/export/activity-logs/${Date.now()}.csv`;

  // convert logs to csv, upload to s3, and send email with download link as signed url with expiry time of 7 days

  const command = new PutObjectCommand({
    Bucket: STORAGE_BUCKET,
    Key,
    Body: stringify(logs, {
      header: true,
      columns: {
        id: 'Date',
        type: 'Type',
        description: 'Description',
        details: 'Change details',
      },
    }),
  });

  await s3.send(command);

  // create s3 signed url for download
  const preSignedUrlCommand = new GetObjectCommand({
    Bucket: STORAGE_BUCKET,
    Key,
  });

  // 7 days expiry
  const signedUrl = await getSignedUrl(s3, preSignedUrlCommand, { expiresIn: 60 * 60 * 24 * 7 });

  await sendNotification({
    payload: {
      firmId,
      advisorId,
      subject: `Activity Logs Exported`,
      emailType: EmailType.NOTIFICATION_EMAIL,
      sender: {},
      receiver: { name, email },
      metadata: {
        name: name,
        email: email,
        firstName: name?.split(' ')?.[0],
        sender: {},
        notificationText:
          'Your activity logs have been successfully exported. Please check your email for the download link which will expire in 7 days. Thank you!',
        buttonText: 'Download Now',
        buttonUrl: signedUrl,
      },
    },
    notificationType: 'Send Email',
    sourceFunction: context.functionName,
  });
};
