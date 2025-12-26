import {
  AdminLinkProviderForUserCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import type { PreSignUpTriggerHandler } from 'aws-lambda';

const cognito = new CognitoIdentityProviderClient({
  region: 'us-east-1',
});

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const linkProviderToUser = async (username, userPoolId, providerName, providerUserId) => {
  const params = {
    DestinationUser: {
      ProviderAttributeValue: username,
      ProviderName: 'Cognito',
    },
    SourceUser: {
      ProviderAttributeName: 'Cognito_Subject',
      ProviderAttributeValue: providerUserId,
      ProviderName: providerName,
    },
    UserPoolId: userPoolId,
  };

  return cognito.send(new AdminLinkProviderForUserCommand(params));
};

export const handler: PreSignUpTriggerHandler = async (event) => {
  console.log('event %o', event);
  const {
    request: {
      userAttributes: { email },
    },
    userPoolId,
  } = event;

  if (event.triggerSource === 'PreSignUp_AdminCreateUser') {
    return event;
  }

  if (email.includes('+')) {
    throw new Error('Emails with "+" are not allowed.');
  }

  const { Users } = await cognito.send(
    new ListUsersCommand({
      UserPoolId: userPoolId,
      // AttributesToGet: ['sub'],
      Filter: `email = "${email}"`,
    }),
  );

  if (Users?.length) {
    console.log(`User ${email} already existed`);
    throw new Error('User with this email already exists, please Sign in instead');
  }

  event.response.autoConfirmUser = true;
  event.response.autoVerifyEmail = true;
  return event;
};
