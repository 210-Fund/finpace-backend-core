import type { DefineAuthChallengeTriggerHandler } from 'aws-lambda';

export const handler: DefineAuthChallengeTriggerHandler = async (event) => {
  console.log('define auth event %o', event);

  // TODO: might have to handle magic link use case here
  if (event.request.session && event.request.session.find((attempt) => attempt.challengeName !== 'CUSTOM_CHALLENGE')) {
    console.info('We only accept custom challenges; fail auth');
    event.response.issueTokens = false;
    event.response.failAuthentication = true;
  } else if (event.request.session && event.request.session.length >= 3 && event.request.session.slice(-1)[0].challengeResult === false) {
    console.info('The user provided a wrong answer 3 times; fail auth');
    event.response.issueTokens = false;
    event.response.failAuthentication = true;
  } else if (
    event.request.session &&
    event.request.session.length &&
    event.request.session.slice(-1)[0].challengeName === 'CUSTOM_CHALLENGE' && // Doubly stitched, holds better
    event.request.session.slice(-1)[0].challengeResult === true
  ) {
    console.info('The user provided the right answer; succeed auth');
    event.response.issueTokens = true;
    event.response.failAuthentication = false;
  } else {
    console.info('The user did not provide a correct answer yet; present challenge');
    event.response.issueTokens = false;
    event.response.failAuthentication = false;
    event.response.challengeName = 'CUSTOM_CHALLENGE';
  }

  return event;
};
