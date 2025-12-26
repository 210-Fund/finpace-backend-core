import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { sanitizePhoneNumber } from './utils';

const sns = new SNSClient();

export const sendSms = async ({ message, recipientPhoneNumber }) => {
  const num = sanitizePhoneNumber(recipientPhoneNumber);
  if (!message) {
    console.error('No message to send');
    return;
  }

  if (!num) {
    console.error('No recipient phone number to send to');
    return;
  }

  const res = await sns.send(new PublishCommand({ Message: message, PhoneNumber: num }));
  console.log(`SMS sent successfull sent to ${num}`, res.MessageId);
};
