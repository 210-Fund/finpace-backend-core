import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import qs from 'querystring';
import { merge } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import saml2 from 'saml2-js';
import fs from 'fs';
import path from 'path';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getFrontendBaseUrl, redirect, sendError } from '../../../libs/apiGateway';
import { generateStrongPassword } from '../../../libs/utils';
import { toBitsyObjects } from './gwn-util';
import { DEFAULT_NOTIFICATION_EMAIL_SETTINGS } from '../../constants/notifications';
import {
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  AdminUpdateUserAttributesCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  MessageActionType,
} from '@aws-sdk/client-cognito-identity-provider';
import { Integrations } from '../../models/integrations';
import { ActivityType, logActivity } from '../advisors/ledger';

import { ADVISOR_INTEGRATIONS_TABLE, ADVISORS_TABLE, CLIENTS_TABLE, AWS_REGION, USER_POOL_ID, STORAGE_BUCKET } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient();
const s3Bucket = new S3Client({
  region: AWS_REGION,
});

const roleTableMap = {
  advisor: ADVISORS_TABLE,
  client: CLIENTS_TABLE,
};

const uploadImage = (data: string, userId: string, role: string) => {
  const buf = Buffer.from(data.replace(/^data:image\/\w+;base64,/, ''), 'base64');

  return s3Bucket
    .send(
      new PutObjectCommand({
        Bucket: STORAGE_BUCKET as string,
        Key: `public/${role.toLocaleLowerCase()}s/${userId}/images/logo`,
        Body: buf,
        ContentEncoding: 'base64',
        ContentType: 'image/jpeg',
      }),
    )
    .catch((err) => {
      console.error('Unable to upload user avatar', err);
    });
};

const getOrCreateUser = async (user, firmId, role) => {
  const { Users } = await cognito.send(new ListUsersCommand({ UserPoolId: USER_POOL_ID as string, Filter: `email = "${user.email}"` }));

  let sub;
  let cognitoUsername;

  if (Users?.length) {
    console.log(`User (${user.email}) already existed`);
    sub = Users[0].Attributes?.[0].Value;
    cognitoUsername = Users[0].Username;
    const cognitoRole = Users[0].Attributes?.find((att) => att.Name === 'custom:role')?.Value;

    if (cognitoRole !== role) {
      throw new Error(`User (${user.email}) already exists but with a different role (${cognitoRole})`);
    }

    const TableName = roleTableMap[role];

    const existingUser = await ddbDocClient.send(new GetCommand({ TableName, Key: { firmId, id: sub } })).then((res) => res.Item);

    if (!existingUser) {
      throw new Error(`User (${user.email}) does not exist in the DB`);
    }

    const newUser = merge(existingUser, user);
    const promises: Promise<unknown>[] = [ddbDocClient.send(new PutCommand({ TableName, Item: newUser }))];

    if (role === 'client') {
      promises.push(
        cognito.send(
          new AdminUpdateUserAttributesCommand({
            UserAttributes: [
              { Name: 'name', Value: newUser.name },
              {
                Name: 'custom:advisorId',
                Value: user.advisorId,
              },
            ],
            UserPoolId: USER_POOL_ID as string,
            Username: user.email,
          }),
        ),
      );
    }

    await Promise.all(promises);
  } else {
    console.log(`Creating new user - ${role}`);
    const tempPassword = generateStrongPassword();
    const newUserId = uuidv4();
    const params = {
      UserPoolId: USER_POOL_ID as string,
      Username: newUserId,
      TemporaryPassword: tempPassword,
      // DesiredDeliveryMediums: ['EMAIL'],
      MessageAction: MessageActionType.SUPPRESS, // send via send grid
      UserAttributes: [
        {
          Name: 'email',
          Value: user.email,
        },
        {
          Name: 'email_verified',
          Value: 'true',
        },
        {
          Name: 'custom:firmId',
          Value: firmId,
        },
        {
          Name: 'custom:role',
          Value: role,
        },
      ],
    };

    if (user.name) {
      params.UserAttributes.push({
        Name: 'name',
        Value: user.name,
      });
    }

    if (role === 'client') {
      params.UserAttributes.push({
        Name: 'custom:advisorId',
        Value: user.advisorId,
      });
    }

    const data = await cognito.send(new AdminCreateUserCommand(params));
    cognitoUsername = data.User?.Username;
    sub = data.User?.Attributes?.filter((att) => att.Name === 'sub')[0].Value;

    const promises: Promise<unknown>[] = [];

    if (user.logo) {
      promises.push(uploadImage(user.logo, sub, role));
      delete user.logo; // no need to store that in DB any more.
    }

    const newUser = {
      phoneNumber: '',
      address: '',
      country: '',
      state: '',
      city: '',
      zipCode: '',
      ...user,
      id: sub,
      email: user.email,
      firmId,
      name: user.name,
      cognitoUsername,
      cognitoIdentityId: '',
      status: 'active',
      isVerified: role === 'advisor',
      source: 'sso',
      createdAt: new Date().toISOString(),
      settings: {
        emailOn: DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
        suppressEmails: false,
      },
    };

    promises.push(ddbDocClient.send(new PutCommand({ TableName: roleTableMap[role], Item: newUser })));
    // TODO: fix me
    // promises.push(sendInviteEmail({ name: user.name, email: user.email, sender: {}, firmId, [roleMap[role]]: sub }));

    promises.push(
      cognito.send(
        new AdminSetUserPasswordCommand({
          UserPoolId: USER_POOL_ID as string,
          Username: user.email,
          Password: tempPassword,
          Permanent: true,
        }),
      ),
    );

    await Promise.all(promises);
  }

  if (role === 'advisor' && user.fidelityId) {
    await ddbDocClient.send(
      new PutCommand({
        TableName: ADVISOR_INTEGRATIONS_TABLE as string,
        Item: {
          advisorId: sub,
          id: Integrations.fidelity,
          firmId,
          fidelityId: user.fidelityId,
        },
      }),
    );
  }

  return { sub, cognitoUsername };
};

type User = {
  name_id: string;
  attributes: Record<string, unknown>;
};

type SamlResponse = {
  user: User;
};

const sp_options = {
  entity_id: 'bitsyadvisor',
  private_key: '',
  certificate: '',
  assert_endpoint: '',
  force_authn: true,
  // auth_context: { comparison: "exact", class_refs: ["urn:oasis:names:tc:SAML:1.0:am:password"] },
  nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
  sign_get_request: false,
  allow_unencrypted_assertion: true,
};

// Call service provider constructor with options
const sp = new saml2.ServiceProvider(sp_options);

// Initialize options object
const idp_options = {
  sso_login_url: 'https://advisor.gwnsecurities.com/LoginPage/tabid/234/Default.aspx',
  sso_logout_url: '',
  certificates: [fs.readFileSync(path.resolve('./certs/gwn.pem')).toString()],
  force_authn: true,
  require_session_index: false,
  sign_get_request: false,
  allow_unencrypted_assertion: true,
};

// Call identity provider constructor with options
const idp = new saml2.IdentityProvider(idp_options);

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  try {
    const { firmId } = event.pathParameters as { firmId: string };
    const options = { request_body: qs.decode(event.body as string) };
    const samlResponse: SamlResponse = await new Promise((resolve, reject) => {
      sp.post_assert(idp, options, (err: Error, samlResponse: SamlResponse) => {
        if (err) {
          return reject(err);
        }

        console.log('Saml Response %o', samlResponse);
        return resolve(samlResponse);
      });
    });

    const {
      user: { name_id, attributes },
    } = samlResponse;

    const { advisor: ssoAdvisor, client: ssoClient, location } = toBitsyObjects(name_id, attributes);

    const advisor = await getOrCreateUser(ssoAdvisor, firmId, 'advisor');
    console.log(`SSO Successful for Advisor sub: ${advisor.sub} email: ${ssoAdvisor.email}`);

    await logActivity({
      firmId,
      advisorId: advisor.sub,
      description: `User ${ssoAdvisor.name} logged in`,
      details: { email: ssoAdvisor.email, name: ssoAdvisor.name, sub: advisor.sub, role: 'advisor' },
      type: ActivityType.USER_LOGGED_IN,
    });

    let client;
    if (location === 'FormTemplate') {
      client = await getOrCreateUser({ ...ssoClient, advisorId: advisor.sub }, firmId, 'client');
      console.log(`SSO Successful for Client sub: ${client.sub} email: ${ssoClient.email}`);
    }

    // Store challenge as a custom attribute in Cognito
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
        Username: ssoAdvisor.email,
      }),
    );

    if (location === 'FormTemplate') {
      return redirect(
        `${getFrontendBaseUrl(firmId)}/forms/new?token=${encodeURIComponent(`${ssoAdvisor.email},${uuid}`)}&clientId=${client.sub}`,
      );
    }

    return redirect(`${getFrontendBaseUrl(firmId)}?token=${encodeURIComponent(`${ssoAdvisor.email},${uuid}`)}`);
  } catch (err) {
    console.error('Unable to verify Saml', err);
    return sendError(401, { error: `Could not validate Saml Response: ${err.message}` });
  }
};
