import sgMail, { type MailDataRequired } from '@sendgrid/mail';
import { SENDGRID_API_KEY } from '../../../libs/config';

sgMail.setApiKey(SENDGRID_API_KEY as string);

export const sendEmail = async (msg: MailDataRequired) => {
  const emailResult = await sgMail.send(msg);
  console.debug('message id from sendgrid', emailResult[0].headers['x-message-id']);
  return emailResult[0].headers['x-message-id'];
};

export const sendAlertEmail = async ({ name, email, notificationText }) => {
  return sendEmail({
    from: `Finpace Automation <tech@finpace.com>`,
    to: `${name} <${email}>`,
    cc: 'tech@finpace.com',
    subject: `Automation Failed`,
    text: notificationText,
    asm: {
      groupId: 137747,
    },
    mailSettings: {
      bypassListManagement: {
        enable: true,
      },
    },
    categories: ['notification', 'updates', 'transactional'],
  });
};
