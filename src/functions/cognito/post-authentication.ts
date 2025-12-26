import type { PostAuthenticationTriggerHandler } from 'aws-lambda';
import { ActivityType, logActivity } from '../advisors/ledger';

export const handler: PostAuthenticationTriggerHandler = async (event) => {
  console.log('post-auth event %o', event);

  const role = event.request.userAttributes['custom:role'];
  const advisorId = event.request.userAttributes['custom:advisorId'];
  const firmId = event.request.userAttributes['custom:firmId'];

  const email = event.request.userAttributes.email;
  const name = event.request.userAttributes.name;
  const sub = event.request.userAttributes.sub;

  await logActivity({
    firmId,
    advisorId: role === 'client' ? advisorId : sub,
    description: `User ${name} logged in`,
    details: { email, name, sub, role },
    type: ActivityType.USER_LOGGED_IN,
  });

  return event;
};
