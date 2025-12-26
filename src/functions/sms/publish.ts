import { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { getUserInfo, sanitizePhoneNumber } from '../../../libs/utils';
import { SMS_LOG_TABLE } from '../../../libs/config';

const sns = new SNSClient();

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const { recipientId, recipientPhoneNumber, message, advisorId } = JSON.parse(event.body as string);
  if (!recipientPhoneNumber || !recipientId || !message) {
    return sendError(400, { error: 'The function must be called with recipientPhoneNumber, recipientId and message.' });
  }

  const role = reqUser['custom:role'];
  const firmId = reqUser['custom:firmId'];
  const sub = reqUser['sub'];

  if (role === 'firm-admin' && !advisorId) {
    return sendError(400, { error: 'Firm Admin should specify the advisorId during sending the message.' });
  }

  const res = await sns.send(new PublishCommand({ Message: message, PhoneNumber: sanitizePhoneNumber(recipientPhoneNumber) }));

  let advId;
  let clntId;

  if (role === 'firm-admin') {
    advId = advisorId;
    clntId = recipientId;
  } else if (role === 'advisor') {
    advId = sub;
    clntId = recipientId;
  } else {
    advId = recipientId;
    clntId = sub;
  }

  const item = {
    firmId,
    messageId: res.MessageId,
    type: 'sms-sent',
    advisorId: advId,
    clientId: clntId,
    recipientPhoneNumber,
    message,
    senderRole: role,
    senderId: sub,
    createdAt: new Date().toISOString(),
  };

  await ddbDocClient.send(new PutCommand({ TableName: SMS_LOG_TABLE as string, Item: item }));

  return formatJSONResponse({ message: item }, event);
};
