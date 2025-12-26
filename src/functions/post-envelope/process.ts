import { EventBridgeEvent } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { execute } from '../gwn/sftp';
import { downloadPdf, makePdfLib } from '../docusign/download-document';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { MailDataRequired } from '@sendgrid/mail';
import { sendEmailSync } from '../notifications/email';
import { getFrontendBaseUrl } from '../../../libs/apiGateway';
import { authorizedFirmSenders, FIRM_ADMINS_TABLE } from '../../../libs/config';
import { EmailType } from '../../../libs/types';

const downloadAllFirmAdmins = async (firmId: string) => {
  return ddbDocClient
    .send(
      new QueryCommand({
        TableName: FIRM_ADMINS_TABLE as string,
        KeyConditionExpression: 'firmId = :firmId',
        ExpressionAttributeValues: {
          ':firmId': firmId,
        },
      }),
    )
    .then((res) => res.Items || []);
};

const sendPdfToRecipients = async ({
  firmId,
  formId,
  client,
  templateId,
  recipients,
  advisor,
  envelopeId,
  signingEventType,
  isManualCompletion,
}) => {
  const promises: any[] = [];

  if (signingEventType === 'finpaceSign') {
    promises.push(makePdfLib(firmId, advisor.id, client.id, formId, templateId, envelopeId));
  } else {
    promises.push(downloadPdf(firmId, formId, templateId, envelopeId));
  }

  promises.push(downloadAllFirmAdmins(firmId));

  const [pdf, firmAdmins] = await Promise.all(promises);

  const { email: authorizedFirmEmail = '' } = authorizedFirmSenders[firmId] || {};
  const senderEmail = authorizedFirmEmail || 'tech@finpace.com';

  const compositeName = Object.values(recipients)
    .filter((r: any) => r.roleName === 'client_1' || r.roleName === 'client_2')
    .map((r: any) => r.name)
    .join(' and ');

  const subject = `Signature Completed for ${compositeName}`;

  const emailsAlreadyScanned = {};
  const ccAlreadyScanned = {};

  const to = Object.keys(recipients)
    .filter((r) => {
      if (emailsAlreadyScanned[recipients[r].email]) {
        return false;
      }

      emailsAlreadyScanned[recipients[r].email] = true;

      if (isManualCompletion) {
        // in case of manual completion, we need to skip the client_1 and client_2 recipients
        return recipients[r].roleName !== 'client_1' && recipients[r].roleName !== 'client_2';
      }

      return true;
    })
    .map((r) => ({
      email: recipients[r].email,
      name: recipients[r].name,
    }));

  const cc = firmAdmins
    .filter((admin) => {
      if (ccAlreadyScanned[admin.email] || emailsAlreadyScanned[admin.email]) {
        return false;
      }

      ccAlreadyScanned[admin.email] = true;

      return admin.email !== advisor.email && admin.settings?.emailOn?.ENVELOPE_COMPLETED;
    })
    .map((admin) => ({
      email: admin.email,
      name: admin.name,
    }));

  // if pdf is not a buffer, convert it to buffer
  const pdfBuffer = pdf instanceof Buffer ? pdf : Buffer.from(pdf);

  const msg: MailDataRequired = {
    from: `${advisor.name} <${senderEmail}>`,
    to,
    cc,
    html: '', // sendEmailSync will hydrate this
    replyTo: `${advisor.name} <${advisor.email}>`,
    subject,
    asm: {
      groupId: 137308,
    },
    mailSettings: {
      bypassListManagement: {
        enable: true,
      },
    },
    categories: ['envelopes', 'documents'],
    attachments: [
      {
        content: pdfBuffer.toString('base64'),
        filename: `${envelopeId}-signed.pdf`,
        type: 'application/pdf',
        disposition: 'attachment',
      },
    ],
  };

  await sendEmailSync({
    msg,
    emailType: EmailType.ENVELOPE_COMPLETED_EMAIL,
    advisorId: advisor.id,
    metadata: {
      name: compositeName,
      firstName: compositeName.split(' ')?.[0],
      sender: {
        name: advisor.name,
        email: advisor.email,
      },
      buttonText: 'Go to dashboard',
      buttonUrl: `${getFrontendBaseUrl(firmId)}/auth/login`,
    },
  });
};

export const handler = async (event: EventBridgeEvent<string, Record<string, any>>) => {
  console.debug('Event Detail %o', event.detail);

  const { firmId, type } = event.detail;

  if (type === 'docubuild') {
    await sendPdfToRecipients(event.detail as any);
  } else if (firmId === 'GWN' || firmId === 'aspen') {
    // TODO: make it generic when there are more post processing use cases.
    await execute(event.detail);
  }
};
