export enum EmailType {
  NONE = 'none',
  NOTIFICATION_EMAIL = 'notification-email',
  INVITE_EMAIL = 'invite-email',
  ADVISOR_INVITE_EMAIL = 'advisor-invite-email',
  DISCLOSURE_EMAIL = 'disclosure-email',
  ENVELOPE_COMPLETED_EMAIL = 'envelope-completed-email',
}

export type EmailDetail = {
  firmId: string;
  advisorId: string;
  emailType?: EmailType;
  emailTemplateId?: string;
  sender: {
    name: string;
    email: string;
  };
  receiver: {
    name: string;
    email: string;
  };
  metadata?: Record<string, any>;
};
