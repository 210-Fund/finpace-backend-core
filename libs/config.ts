const stage = process.env.STAGE || 'dev';

const userPools = {
  dev: 'us-east-1_CJjDdj7gr',
  prod: 'us-east-1_ETgyYDHTB',
};

const cognitoClientIds = {
  dev: '39koo1m2verlg0p3jna22os6ep',
  prod: '7g8sc6ol80d19fjos46igpqd3k',
};

export const USER_POOL_ID = userPools[stage];
export const COGNITO_CLIENT_ID = cognitoClientIds[stage];
export const STRIPE_TOKEN = process.env.STRIPE_TOKEN;

// SendGrid API key is read from environment. The previous literal in this file has been
// committed to source control and MUST be rotated in the SendGrid dashboard before this
// change is deployed. See docs/incident-iac-signing-2026-05.md.
export const SENDGRID_API_KEY = process.env.SENDGRID_API_KEY;
export const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

export const AWS_REGION = process.env.AWS_REGION || 'us-east-1';
export const STAGE = stage;
export const STORAGE_BUCKET = `bitsy-storage-${stage}`;

export const EMAIL_TEMPLATES_TABLE = `${STAGE}-advisor-email-templates`;
export const CLIENTS_TABLE = `${STAGE}-clients`;
export const TEMPLATES_TABLE = `${STAGE}-templates`;
export const FORMS_TABLE = `${STAGE}-forms`;
export const ADVISORS_TABLE = `${STAGE}-advisors`;
export const FIRMS_TABLE = `${STAGE}-firms`;
export const FIRM_ADMINS_TABLE = `${STAGE}-firm-admins`;
export const ENVELOPES_TABLE = `${STAGE}-envelopes`;
export const LIBRARY_TEMPLATES_TABLE = `${STAGE}-library-templates`;
export const NOTIFICATIONS_TABLE = `${STAGE}-notifications`;
export const FIRM_INTEGRATIONS_TABLE = `${STAGE}-firm-integrations`;
export const ADVISOR_INTEGRATIONS_TABLE = `${STAGE}-advisor-integrations`;
export const SCHEDULED_AUTOMATIONS_TABLE = `${stage}-scheduled-automations`;
export const AUTOMATIONS_TABLE = `${stage}-automations`;
export const ZAPIER_TABLE = `${stage}-advisor-zapier`;
export const CASE_NOTES_TABLE = `${stage}-case-notes`;
export const SMS_LOG_TABLE = `${stage}-sms-logs`;
export const ACTIVITY_LOGS_TABLE = `${STAGE}-activity-logs`;
export const ADVISOR_BLOG_POSTS_TABLE = `${STAGE}-advisor-blog-posts`;
export const ADVISOR_CALENDAR_TABLE = `${STAGE}-advisor-calendar-events`;

export const EVENT_BUS = `bitsy-event-bus-${STAGE}`;

export const STRIPE_WEBHOOKS = process.env.STRIPE_WEBHOOKS;
export const STRIPE_EVENT_SIGNING = process.env.STRIPE_EVENT_SIGNING;

export const authorizedFirmSenders = {
  GWN: {
    name: 'GWN Securities',
    email: 'gwnforms@gwnsecurities.com',
  },
  aspen: {
    name: 'AspenMark Wealth Management',
    email: 'gwnforms@gwnsecurities.com',
  },
  JALINSKI: {
    name: 'Wealth Quarterback LLC',
    email: 'service@wealthquarterback.com',
  },
  '292557a1-4070-40d6-8a47-c11ff9e50784': {
    name: 'ProsperiFi LLC',
    email: 'team@prosperifi.com',
  },
  xypn: {
    name: 'XYPN Sapphire',
    // email: 'support@xypnsapphire.com',
  },
  atlanticwp: {
    name: 'Atlantic Wealth Partners',
    email: 'service@atlanticwp.com',
  },
};

const CDNS = {
  dev: 'https://dev-cdn.finpace.com',
  prod: 'https://cdn.finpace.app',
};

export const CDN = CDNS[STAGE];
