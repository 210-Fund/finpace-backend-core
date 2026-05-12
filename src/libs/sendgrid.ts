import sgMail, { MailDataRequired } from '@sendgrid/mail';
import { getFrontendBaseUrl } from '../../libs/apiGateway';
import { EmailType, type EmailDetail } from '../../libs/types';
import { authorizedFirmSenders } from '../../libs/config';
import { SENDGRID_API_KEY } from '../../libs/config';
import { sendMessageToEventBridge } from '../../libs/pub';

if (SENDGRID_API_KEY) {
  sgMail.setApiKey(SENDGRID_API_KEY);
} else {
  console.warn('SENDGRID_API_KEY env var is not set; outbound email will fail until configured.');
}

export const sendEmail = async (msg: MailDataRequired) => {
  const emailResult = await sgMail.send(msg);
  console.debug('message id from sendgrid', emailResult[0].headers['x-message-id']);
  return emailResult[0].headers['x-message-id'];
};

export const sentLoginCodeEmail = async ({ html, email, firmName, firmId }) => {
  const fromEmail = authorizedFirmSenders[firmId]?.email || 'tech@finpace.com';
  const payload: MailDataRequired = {
    from: `${firmName || 'Finpace'} <${fromEmail}>`,
    to: email,
    subject: 'Your secret login code',
    content: [
      {
        type: 'text/html',
        value: html,
      },
    ],
  };

  const messageId = await sendEmail(payload);
  console.info('successfully sent login code email.', messageId);
};

export const sendInviteEmail = async ({ name, email, userType = '', sender, firmId, advisorId, sourceFunction }) => {
  const userInfo = Buffer.from(JSON.stringify({ name, email })).toString('base64');

  await sendMessageToEventBridge({
    detail: {
      firmId,
      advisorId,
      emailType: userType === 'client' ? EmailType.INVITE_EMAIL : EmailType.ADVISOR_INVITE_EMAIL,
      sender: {
        name: sender?.name || 'Finpace',
        email: authorizedFirmSenders[firmId]?.email || 'tech@finpace.com',
      },
      receiver: { name, email },
      userType,
      metadata: {
        name,
        email,
        firstName: name.split(' ')?.[0],
        sender,
        buttonUrl: `${getFrontendBaseUrl(firmId)}/auth/login?userInfo=${userInfo}`,
      },
    },
    detailType: 'Send Email',
    source: sourceFunction,
  });
};

export const sendSignupNotification = async ({ firmName, firmEmail, env }) => {
  const senderName = 'Finpace';
  const senderEmail = 'help@finpace.com';
  const msg = {
    from: `${senderName} <${senderEmail}>`,
    to: `Finpace <help@finpace.com>`,
    templateId: 'd-2245a9bd7f1a42bbb6208805463574c7',
    dynamicTemplateData: {
      firm_name: firmName,
      firm_email: firmEmail,
      env,
    },
    asm: {
      groupId: 137747,
    },
    mailSettings: {
      bypassListManagement: {
        enable: true,
      },
    },
    categories: ['notification', 'updates', 'transactional'],
  };

  const messageId = await sendEmail(msg);
  console.info('successfully sent signup notification.');
  return messageId;
};

export type NotificationEmail = {
  name: string;
  email: string;
  subject?: string;
  notificationText: string;
  firmId: string;
  advisorId: string;
  sender?: { name: string; email: string; id?: string };
  clientId?: string;
  buttonText?: string;
  cc?: string[];
  buttonUrl?: string;
  sourceFunction: string;
};

export const sendNotificationEmail = async ({
  name,
  email,
  notificationText,
  firmId,
  advisorId,
  sender,
  clientId = '',
  buttonText = '',
  cc = [],
  buttonUrl = '/auth/login',
  sourceFunction,
  subject,
}: NotificationEmail) => {
  const frontEndUrl = getFrontendBaseUrl(firmId);
  const btnUrl = `${frontEndUrl}${buttonUrl}`;
  const senderName = sender?.name || authorizedFirmSenders[firmId]?.name || 'Finpace';
  const senderEmail = authorizedFirmSenders[firmId]?.email || 'tech@finpace.com';

  const subjectFinal = subject || `Notification from ${senderName}`;

  const senderObj = {
    name: senderName,
    email: senderEmail,
  };

  await sendMessageToEventBridge({
    detail: {
      firmId,
      advisorId,
      clientId,
      subject: subjectFinal,
      emailType: EmailType.NOTIFICATION_EMAIL,
      sender: senderObj,
      receiver: { name, email },
      cc,
      metadata: {
        name,
        email,
        firstName: name?.split(' ')?.[0],
        sender: sender || senderObj,
        notificationText,
        buttonText: buttonText || 'Go to dashboard',
        buttonUrl: btnUrl,
      },
    } as EmailDetail,
    detailType: 'Send Email',
    source: sourceFunction,
  });
};
