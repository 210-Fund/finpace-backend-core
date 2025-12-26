import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import samlp from 'samlp';
import fs from 'fs';
import path from 'path';
import { ssoFidelity } from '../fidelity/sso';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, getFrontendBaseUrl, sendError } from '../../../libs/apiGateway';
import { getCertName, getSsoUrl } from './lib';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const role = reqUser['custom:role'];
  const { integration } = event.pathParameters || {};

  if (role === 'client') {
    return sendError(403, { error: 'only firm-admin and advisors are allowed for this operation' });
  }

  const { advisor } = JSON.parse(event.body!);

  if (!advisor) {
    return sendError(400, { error: 'advisor is required.' });
  }

  if (integration === 'fidelity') {
    if (!advisor.fidelityId) {
      return sendError(400, { error: 'advisor.fidelityId is required.' });
    }
    const { samlResponse } = await ssoFidelity(advisor);
    return formatJSONResponse({ samlResponse }, event);
  }

  const samlResponse = await new Promise((res, rej) => {
    const bitsyUser = {
      id: advisor.email,
      displayName: advisor.name,
      name: { familyName: advisor.lastName, givenName: advisor.firstName },
      emails: [{ type: 'work', value: advisor.email }],
    };

    samlp.getSamlResponse(
      {
        issuer: 'BitsySSO',
        cert: fs.readFileSync(path.join(`./certs/schwab/${getCertName()}_SSL.cer`)),
        key: fs.readFileSync(path.join(`./certs/schwab/${getCertName()}_SSL.pem`)),
        RelayState: getFrontendBaseUrl(firmId),
        getPostURL: () => {
          return '';
        },
        recipient: getSsoUrl(),
        destination: getSsoUrl(),
        audience: 'BitsySSO',
        lifetimeInSeconds: 1 * 24 * 60 * 60, // 1 day
      },
      bitsyUser,
      (err, response) => {
        if (err) {
          console.error(err);
          return rej(err);
        }
        console.info('created saml response for: %s', advisor.email);
        return res(Buffer.from(response).toString('base64'));
      },
    );
  });

  return formatJSONResponse({ samlResponse }, event);
};
