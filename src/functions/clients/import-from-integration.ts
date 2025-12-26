import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { AdminGetUserCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { getRedtailMasterAccount as getRedtailClient } from '../redtail/contacts/getClientV2';
import { getWealthboxClient } from '../wealthbox/main';
import { isNil, merge } from 'lodash';
import { createClient } from './create';
import { CASE_NOTES_TABLE, USER_POOL_ID, CLIENTS_TABLE, ADVISOR_INTEGRATIONS_TABLE, FIRM_INTEGRATIONS_TABLE } from '../../../libs/config';

const cognito = new CognitoIdentityProviderClient();

const integrationMap = {
  redtail: getRedtailClient,
  // salesforce: getSalesforceClient,
  wealthbox: getWealthboxClient,
};

const allowedIntegrationTypes = ['redtail', 'wealthbox'];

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

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const firmId = reqUser['custom:firmId'];
  const userRole = reqUser['custom:role'];
  const senderName = reqUser['name'];
  const senderEmail = reqUser['email'];
  const sub = reqUser['sub'];

  const {
    integrationOwner,
    clientId,
    clientEmail,
    integrationContactId,
    integrationType,
    advisorId,
    clientType = 'client',
  } = JSON.parse(event.body || ('{}' as string));

  if (!['firm', 'advisor'].includes(integrationOwner)) {
    return sendError(400, { error: 'integrationOwner (firm or advisor) should be passed.' });
  }

  if (!allowedIntegrationTypes.includes(integrationType as string)) {
    return sendError(400, { error: `invalid integration type. possible values: ${allowedIntegrationTypes}` });
  }

  if (userRole === 'client') {
    return sendError(403, { error: 'Operation allowed only for firm-admins and advisors.' });
  }

  if (isNil(integrationContactId) || integrationContactId === '') {
    return sendError(400, { error: 'integrationContactId should be passed.' });
  }

  if (!clientEmail && !clientId) {
    return sendError(400, { error: 'At least one of clientEmail or clientId should be passed.' });
  }

  if (userRole === 'firm-admin' && !advisorId && !clientId) {
    return sendError(400, { error: 'advisorId should be passed for firm-admins' });
  }

  if (integrationContactId === 'all') {
    // TODO: post a message on event bus
    return formatJSONResponse({ message: 'importing all contacts' }, event);
  }

  let client;
  let finalClientId = clientId;
  if (!finalClientId) {
    try {
      const cUser = await cognito.send(new AdminGetUserCommand({ UserPoolId: USER_POOL_ID as string, Username: clientEmail }));
      const role = cUser?.UserAttributes?.find((at) => at.Name === 'custom:role')?.Value;
      const cFirmId = cUser?.UserAttributes?.find((at) => at.Name === 'custom:firmId')?.Value;
      const cAdvisorId = cUser?.UserAttributes?.find((at) => at.Name === 'custom:advisorId')?.Value;

      if (cFirmId !== firmId) {
        return sendError(400, { error: `This user is already registered with another firm.` });
      }

      if (role !== 'client') {
        return sendError(400, { error: `Found an existing user who is a ${role}.` });
      }

      if ((userRole === 'firm-admin' && cAdvisorId !== advisorId) || (userRole === 'advisor' && cAdvisorId !== sub)) {
        return sendError(400, { error: `This user is already registered with another advisor.` });
      }

      finalClientId = cUser?.UserAttributes?.find((at) => at.Name === 'sub')?.Value;

      return sendError(400, { error: `Client already exists.`, clientId: finalClientId });
    } catch (err) {
      if (err.name === 'UserNotFoundException') {
        console.info('User not found in cognito');
      }
    }
  } else {
    client = ddbDocClient.send(new GetCommand({ TableName: CLIENTS_TABLE as string, Key: { firmId, id: clientId } })).then((r) => r.Item);

    if (!client) {
      return sendError(404, { error: 'client not found' });
    }
  }

  const integration = await ddbDocClient
    .send(
      new GetCommand({
        TableName: (integrationOwner === 'advisor' ? ADVISOR_INTEGRATIONS_TABLE : FIRM_INTEGRATIONS_TABLE) as string,
        Key: {
          id: integrationType,
          [integrationOwner === 'advisor' ? 'advisorId' : 'firmId']: integrationOwner === 'advisor' ? sub : firmId,
        },
      }),
    )
    .then((r) => r.Item);

  if (!integration) {
    return sendError(404, { error: 'integration not found' });
  }

  try {
    const user = await integrationMap[integrationType as string]({
      ...integration,
      email: clientEmail,
      contactId: integrationContactId,
    });

    const { notes, importantInfo, ...rest } = user;

    let res;
    if (!finalClientId) {
      // create user in cognito and db
      client = await createClient(
        {
          email: clientEmail,
          advisorId: advisorId || sub,
          firmId,
          isProspect: clientType === 'prospect',
          senderEmail,
          senderName,
          others: rest,
        },
        context,
      );

      finalClientId = client.id;
      res = client;
    } else {
      res = merge(client, rest);
    }

    if (notes?.length || importantInfo) {
      // insert into notes table
      await insertIntoCaseNotes([...notes, { ...importantInfo }], finalClientId, integrationType);
    }

    return formatJSONResponse(res, event);
  } catch (err) {
    console.error('error', err);
    if (err.code >= 400) {
      return sendError(err.code, { error: err.message, code: err.code });
    }

    throw err;
  }
};
