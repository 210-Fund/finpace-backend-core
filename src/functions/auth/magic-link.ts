import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { AdminUpdateUserAttributesCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { v4 as uuidv4 } from 'uuid';
import { formatJSONResponse, getFrontendBaseUrl, sendError } from '../../../libs/apiGateway';
import { getUserInfo } from '../../../libs/utils';
import { USER_POOL_ID } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient({
  region: 'us-east-1',
});

export const createMagicLink = async (email) => {
  // Store challenge as a custom attribute in Cognito
  console.log(`Create magic link for ${email}`);
  const uuid = uuidv4();

  await cognito.send(
    new AdminUpdateUserAttributesCommand({
      UserAttributes: [
        {
          Name: 'custom:authChallenge',
          Value: uuid,
        },
      ],
      UserPoolId: USER_POOL_ID as string,
      Username: email,
    }),
  );

  return `${getFrontendBaseUrl()}?token=${encodeURIComponent(`${email},${uuid}`)}`;
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const requestingUserEmail = reqUser['email'];
  const domain = requestingUserEmail.split('@')[1];

  if (domain !== 'finpace.com') {
    return sendError(403, { error: 'User is not a Finpace admin.' });
  }

  try {
    const { email } = JSON.parse(event.body as string);

    if (!email) {
      return sendError(400, { error: `email is required.` });
    }

    const link = await createMagicLink(email);
    return formatJSONResponse({ magicLink: link }, event);
  } catch (err) {
    console.error('Unable to generate magic link', err);
    return sendError(401, { error: `Unable to generate magic link: ${err.message}` });
  }
};
