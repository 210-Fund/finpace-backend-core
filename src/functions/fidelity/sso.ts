import samlp from 'samlp';
import fs from 'fs';
import path from 'path';

const consumerServiceUrl = 'https://login.advisorchannel.com/ftgw/Fas/nfExternal/WCRep/InboundSSO/consumer/sp/ACS.saml2';

export const ssoFidelity = async (advisor) => {
  const samlResponse = await new Promise((res, rej) => {
    const finpaceUser = {
      id: advisor.fidelityId,
      displayName: advisor.name,
      name: { familyName: advisor.lastName, givenName: advisor.firstName },
      emails: [{ value: advisor.email }],
    };

    samlp.getSamlResponse(
      {
        // signAssertion: true, // default is true, if not provided with boolean
        issuer: 'GWN',
        cert: fs.readFileSync(path.join(`./certs/fidelity/c.pem`)),
        key: fs.readFileSync(path.join(`./certs/fidelity/k.pem`)),
        recipient: consumerServiceUrl,
        destination: consumerServiceUrl,
        // @ts-expect-error - samlp types are incorrect
        nameIdFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified',
        audience: 'urn:sp:GWNSecurities:WCProd',
        lifetimeInSeconds: 5 * 60, // 5 minutes
      },
      finpaceUser,
      (err, response) => {
        if (err) {
          console.error(err);
          return rej(err);
        }
        return res(Buffer.from(response).toString('base64'));
      },
    );
  });

  return { samlResponse };
};
