import { EventBridgeEvent } from 'aws-lambda';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { importHandler } from '../../handlers/import-handler';
import { sendAlertEmail } from '../../libs/sendgrid';
import { updateItem } from '../../../../src/libs/updateDynamoDBItem';
import { AUTOMATIONS_TABLE, AWS_REGION, STORAGE_BUCKET } from '../../../../libs/config';
import { EmailType } from '../../../../libs/types';
import { sendNotification } from '../../../../libs/pub';
import { getFrontendBaseUrl } from '../../../../libs/apiGateway';

const s3Bucket = new S3Client({
  region: AWS_REGION,
});

const handlers = {
  import: importHandler,
};

export const handler = async (event: EventBridgeEvent<string, Record<string, unknown>>, context) => {
  console.log('async event %o', event);

  const { id, firmId, type }: any = event.detail;

  const automationItem = await updateItem(
    AUTOMATIONS_TABLE as string,
    { id, firmId },
    ['status', 'startedAt'],
    {
      status: 'started',
      startedAt: new Date().toISOString(),
    },
    false,
  );

  const res = await handlers[type as string](event);

  await s3Bucket
    .send(
      new PutObjectCommand({
        Bucket: STORAGE_BUCKET,
        Key: `public/firms/${firmId}/automation-dumps/${id}.json`,
        Body: JSON.stringify(res, null, 2),
        ContentType: 'application/json',
      }),
    )
    .catch((err) => {
      console.error('Unable to upload template json', err);
    });

  delete res.resultArray;

  const { submitterEmail, submitterName, advisorId } = automationItem;

  if (res.status === 'failed') {
    // send email to user
    await sendAlertEmail({
      email: submitterEmail,
      name: submitterName,
      notificationText: `Your automation with id ${id} failed. Reason: ${res.statusReason}.`,
    });
  }

  const { statusReason } = res;

  await sendNotification({
    payload: {
      firmId,
      advisorId,
      subject: `Your automation has ${res.status}`,
      emailType: EmailType.NOTIFICATION_EMAIL,
      sender: {},
      receiver: { name: submitterName, email: submitterEmail },
      metadata: {
        name: submitterName,
        email: submitterEmail,
        firstName: submitterName?.split(' ')?.[0],
        sender: {},
        notificationText: statusReason || `Your automation with id ${id} has ${res.status}`,
        buttonText: 'Go to Automation Hub',
        buttonUrl: `${getFrontendBaseUrl(firmId)}/automations`,
      },
    },
    notificationType: 'Send Email',
    sourceFunction: context.functionName,
  });

  await updateItem(AUTOMATIONS_TABLE as string, { id, firmId }, ['status', 'completedAt'], res, false);
};
