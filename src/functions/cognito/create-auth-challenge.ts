import type { CreateAuthChallengeTriggerHandler } from 'aws-lambda';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { CognitoIdentityProviderClient, AdminDeleteUserAttributesCommand } from '@aws-sdk/client-cognito-identity-provider';
import { defaultConfig } from '../../../libs/login-code-email';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { FIRMS_TABLE, USER_POOL_ID } from '../../../libs/config';
import { sentLoginCodeEmail } from '../../libs/sendgrid';

const cognito = new CognitoIdentityProviderClient({
  region: 'us-east-1',
});

const getFirmName = async (firmId: string) => {
  const firm = await ddbDocClient
    .send(
      new GetCommand({
        TableName: FIRMS_TABLE,
        Key: { id: firmId },
        ProjectionExpression: '#name',
        ExpressionAttributeNames: { '#name': 'name' },
      }),
    )
    .then((data) => data.Item);

  return firm?.name || 'Finpace';
};

// random 6 digit number
const randomDigits = () => {
  const digits: number[] = [];
  for (let i = 0; i < 6; i++) {
    digits.push(Math.floor(Math.random() * 10));
  }
  return digits;
};

const sendEmail = async (email: string, secretLoginCode: string, firmId: string) => {
  console.log('firmId', firmId); // TODO: replace with Firm Logo
  const firmName = await getFirmName(firmId);
  const html = defaultConfig.replace('{{code}}', secretLoginCode);
  await sentLoginCodeEmail({ html, email, firmName, firmId });
};

const deleteCustomChallenge = async (email: string) => {
  await cognito.send(
    new AdminDeleteUserAttributesCommand({
      UserAttributeNames: ['custom:authChallenge'],
      UserPoolId: USER_POOL_ID as string,
      Username: email,
    }),
  );
};

export const handler: CreateAuthChallengeTriggerHandler = async (event) => {
  console.log('create auth event %o', event);

  let challenge: string;
  const email = event.request.userAttributes.email;
  const firmId = event.request.userAttributes['custom:firmId'];
  if (!event.request.session || !event.request.session.length) {
    console.info('This is a new auth session');
    if (event.request.userAttributes['custom:authChallenge']) {
      challenge = event.request.userAttributes['custom:authChallenge'];
      await deleteCustomChallenge(email);
    } else {
      console.info('Generate a new secret login code and mail it to the user');
      challenge = randomDigits().join('');
      await sendEmail(email, challenge, firmId);
    }
  } else {
    // There's an existing session. Don't generate new digits but
    // re-use the code from the current session. This allows the user to
    // make a mistake when keying in the code and to then retry, rather
    // the needing to e-mail the user an all new code again.

    console.info("There's an existing session. Don't generate new digits");
    const previousChallenge = event.request.session.slice(-1)[0];
    console.log('resuing the code', previousChallenge.challengeMetadata);
    challenge = previousChallenge.challengeMetadata!.match(/CODE-(\d*)/)![1];
  }

  // This is sent back to the client app
  event.response.publicChallengeParameters = {
    email,
  };

  // Add the secret login code to the private challenge parameters
  // so it can be verified by the "Verify Auth Challenge Response" trigger
  event.response.privateChallengeParameters = { challenge };

  // Add the secret login code to the session so it is available
  // in a next invocation of the "Create Auth Challenge" trigger
  event.response.challengeMetadata = `CODE-${challenge}`;

  console.log('challenge', challenge);

  return event;
};
