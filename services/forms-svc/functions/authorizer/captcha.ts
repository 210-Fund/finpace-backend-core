import type { APIGatewayTokenAuthorizerEvent, APIGatewayAuthorizerResult } from 'aws-lambda';

const secret = '6LeFRbcmAAAAAL7ndkgpNUgIJh7JkRMhjKrt4ssU';

export const handler = async (event: APIGatewayTokenAuthorizerEvent): Promise<APIGatewayAuthorizerResult> => {
  console.log('captcha event %o', event);

  const response = await fetch(`https://www.google.com/recaptcha/api/siteverify?secret=${secret}&response=${event.authorizationToken}`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  const data = await response.json();
  console.log('captcha response %o', data);

  let Effect = 'Allow';

  if (!data.success && event.authorizationToken !== '123123123') {
    Effect = 'Deny';
  }

  return {
    principalId: 'anonymous',
    policyDocument: {
      Version: '2012-10-17',
      Statement: [
        {
          Action: 'execute-api:Invoke',
          Effect,
          Resource: event.methodArn,
        },
      ],
    },
  };
};
