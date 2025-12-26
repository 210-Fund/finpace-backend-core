import type { VerifyAuthChallengeResponseTriggerHandler } from 'aws-lambda';

export const handler: VerifyAuthChallengeResponseTriggerHandler = async (event) => {
  console.log('verify auth event %o', event);

  // Get challenge and timestamp from user attributes
  const expectedAnswer = event.request.privateChallengeParameters.challenge;

  // 1. Check if code is equal to what we expect...
  if (event.request.challengeAnswer === expectedAnswer) {
    event.response.answerCorrect = true;
  } else {
    event.response.answerCorrect = false;
  }

  return event;
};

// https://aws.amazon.com/blogs/mobile/implementing-passwordless-email-authentication-with-amazon-cognito/
