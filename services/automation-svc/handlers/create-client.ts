import { v4 as uuidv4 } from 'uuid';
import { mergeWith, isArray } from 'lodash';
import {
  CognitoIdentityProviderClient,
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  MessageActionType,
  AdminGetUserCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { AWS_REGION, USER_POOL_ID, CLIENTS_TABLE, CASE_NOTES_TABLE } from '../../../libs/config';
import { DEFAULT_NOTIFICATION_EMAIL_SETTINGS } from '../../../libs/constants';
import { generateStrongPassword } from '../../../libs/utils';

const cognito = new CognitoIdentityProviderClient({
  region: AWS_REGION,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const insertIntoCaseNotes = async (notes: any[], clientId: string, source: string) => {
  await Promise.all(
    notes.map((note) =>
      ddbDocClient.send(
        new PutCommand({
          TableName: CASE_NOTES_TABLE as string,
          Item: {
            noteId: `${Date.now()}`,
            clientId,
            text: note.body || note.content,
            createdAt: note.created_at,
            updatedAt: note.updated_at,
            importId: `${source}-${note.id}`,
          },
        }),
      ),
    ),
  ).catch((err) => {
    console.error('error inserting into case notes', err);
  });
};

export const createClient = async ({ source, clientType, firmId, advisorId, crmFields }) => {
  const { name, email, notes, importantInfo, ...rest } = crmFields;

  rest.name = name;
  rest.email = email;
  rest.firmId = firmId;
  rest.advisorId = advisorId;

  console.log(`Starting creating the user (${email})`);
  const tempPassword = generateStrongPassword();
  const newUserId = uuidv4();
  const params = {
    UserPoolId: USER_POOL_ID as string,
    Username: newUserId,
    TemporaryPassword: tempPassword,
    MessageAction: MessageActionType.SUPPRESS,
    UserAttributes: [
      {
        Name: 'email',
        Value: email,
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
        Value: 'client',
      },
      {
        Name: 'custom:advisorId',
        Value: advisorId,
      },
    ],
  };

  if (name) {
    params.UserAttributes.push({
      Name: 'name',
      Value: name,
    });
  }

  let newUser;
  try {
    const data = await cognito.send(new AdminCreateUserCommand(params));
    await cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: USER_POOL_ID as string,
        Username: data.User?.Username,
        Password: tempPassword,
        Permanent: true,
      }),
    );

    newUser = {
      ...rest,
      id: data.User?.Attributes?.filter((att) => att.Name === 'sub')[0].Value,
      email,
      firmId,
      name,
      cognitoUsername: data.User?.Username,
      cognitoIdentityId: '',
      status: 'active',
      isProspect: clientType === 'prospect',
      isVerified: false,
      advisorId,
      source: 'import',
      createdAt: new Date().toISOString(),
      settings: {
        emailOn: DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
        suppressEmails: false,
      },
    };

    await ddbDocClient.send(new PutCommand({ TableName: CLIENTS_TABLE as string, Item: newUser }));
    const clientId = newUser.id;

    if (notes?.length || importantInfo) {
      // insert into notes table
      await insertIntoCaseNotes([...notes, { ...importantInfo }], clientId, source);
    }

    return {
      email,
      clientId,
      clientType,
      status: 'success',
    };
  } catch (err) {
    if (err.name === 'UsernameExistsException') {
      console.error(`user (${email}) already exists.`);

      const data = await cognito.send(
        new AdminGetUserCommand({
          UserPoolId: USER_POOL_ID,
          Username: email,
        }),
      );

      const clientId = data.UserAttributes?.filter((att) => att.Name === 'sub')[0].Value;
      const role = data.UserAttributes?.filter((att) => att.Name === 'custom:role')?.[0]?.Value;
      const Username = data.Username;
      const existingFirmId = data.UserAttributes?.filter((att) => att.Name === 'custom:firmId')?.[0]?.Value;
      const existingAdvisorId = data.UserAttributes?.filter((att) => att.Name === 'custom:advisorId')?.[0]?.Value;

      if (role !== 'client') {
        return {
          clientId,
          email,
          clientType,
          role,
          status: 'failed',
          statusReason: 'user-exists-with-different-role',
        };
      }

      if (existingFirmId !== firmId || existingAdvisorId !== advisorId) {
        return {
          clientId,
          email,
          clientType,
          firmId: existingFirmId,
          advisorId: existingAdvisorId,
          status: 'failed',
          statusReason: 'user-exists-with-different-advisor',
        };
      }

      newUser = {
        ...rest,
        id: clientId,
        email,
        firmId,
        name,
        cognitoUsername: Username,
        cognitoIdentityId: '',
        status: 'active',
        isProspect: clientType === 'prospect',
        isVerified: false,
        advisorId,
        source: 'import',
        createdAt: new Date().toISOString(),
        settings: {
          emailOn: DEFAULT_NOTIFICATION_EMAIL_SETTINGS,
          suppressEmails: false,
        },
      };

      const client = await ddbDocClient
        .send(new GetCommand({ TableName: CLIENTS_TABLE as string, Key: { firmId, id: clientId } }))
        .then((r) => r.Item || {});

      const mergedClient = mergeWith(client, newUser, (objValue, srcValue) => {
        if (!srcValue) {
          return objValue;
        }

        if (isArray(srcValue)) {
          return srcValue;
        }
      });

      await ddbDocClient.send(new PutCommand({ TableName: CLIENTS_TABLE as string, Item: mergedClient }));
      console.log(`Updated the existing user (${email}, ${role}) in the database.`);
      return {
        clientId,
        clientType,
        email,
        status: 'success',
      };
    }

    console.error(`Error creating the new user (${email}): ${err.message}`);
    return {
      email,
      status: 'failed',
      statusReason: err.message,
    };
  }
};
