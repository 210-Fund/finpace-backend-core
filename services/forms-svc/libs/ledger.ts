import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { ACTIVITY_LOGS_TABLE } from '../../../libs/config';

export enum ActivityType {
  USER_LOGGED_IN = 'USER_LOGGED_IN',
  CLIENT_CREATED = 'CLIENT_CREATED',
  CLIENT_UPDATED = 'CLIENT_UPDATED',
  CLIENT_DELETED = 'CLIENT_DELETED',
  ENVELOPE_CREATED = 'ENVELOPE_CREATED',
  ENVELOPE_DECLINED = 'ENVELOPE_DECLINED',
  ENVELOPE_COMPLETED = 'ENVELOPE_COMPLETED',
  SIGNER_SIGNED = 'SIGNER_SIGNED',
  ENVELOPE_UPDATED = 'ENVELOPE_UPDATED',
  ENVELOPE_DELETED = 'ENVELOPE_DELETED',
  FORM_CREATED = 'FORM_CREATED',
  FORM_ASSIGNED = 'FORM_ASSIGNED',
  FORM_REVIEWED = 'FORM_REVIEWED',
  FORM_COMPLETED = 'FORM_COMPLETED',
  FORM_CANCELLED = 'FORM_CANCELLED',
  DISCLOSURE_SENT = 'DISCLOSURE_SENT',
  NOTE_ADDED = 'NOTE_ADDED',
  SMS_SENT = 'SMS_SENT',
  ADVISOR_CREATED = 'ADVISOR_CREATED',
  ADVISOR_UPDATED = 'ADVISOR_UPDATED',
  ADVISOR_DELETED = 'ADVISOR_DELETED',
}

interface LogActivity {
  firmId: string;
  advisorId: string;
  description: string;
  details: Record<string, any> | Record<string, any>[];
  type: ActivityType;
}

export const logActivity = async (log: LogActivity): Promise<Record<string, any>> => {
  const { firmId, advisorId, description, details, type } = log;

  const params = {
    TableName: ACTIVITY_LOGS_TABLE,
    Item: {
      firmId,
      id: `${Date.now()}`,
      advisorId,
      description,
      details,
      type,
    },
  };

  try {
    await ddbDocClient.send(new PutCommand(params));
    return params.Item;
  } catch (error) {
    console.error('Error logging activity', error);
    throw error;
  }
};
