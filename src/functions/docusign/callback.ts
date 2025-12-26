import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { ChangeLevel, notify } from '../../../libs/pub';
import { ENVELOPES_TABLE, TEMPLATES_TABLE } from '../../../libs/config';

const getEnvelopeDataFromDB = async (firmId, envelopeId) => {
  const dbRes = await ddbDocClient.send(new GetCommand({ TableName: ENVELOPES_TABLE as string, Key: { firmId, id: envelopeId } }));
  return dbRes['Item'];
};

const getTemplateTitle = async (firmId, id) => {
  const template = await ddbDocClient.send(new GetCommand({ TableName: TEMPLATES_TABLE as string, Key: { firmId, id } }));
  return template?.Item?.title;
};

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const { envelopeId, recipients, status } = JSON.parse(event.body as string);
  const { firmId } = event.pathParameters!;
  const dbEnvelope = await getEnvelopeDataFromDB(firmId, envelopeId);

  if (!dbEnvelope) {
    console.error('Envelope not found in the db.');
    return sendError(404, { error: 'Envelope not found' });
  }

  const { recipients: dbRecipients, advisorId, clientId, status: dbStatus, templateId } = dbEnvelope;
  const templateTitle = await getTemplateTitle(firmId, templateId);

  const disclosureClients: any[] = [];

  const ExpressionAttributeValues = {};
  const ExpressionAttributeNames = {};

  const envelopeStatusChanged = dbStatus !== status;
  let dbUpdateExpression = envelopeStatusChanged ? `set #st = :s` : '';

  if (envelopeStatusChanged) {
    console.info(`Updating status to ${status} for envelope ID: ${envelopeId} and Firm Id: ${firmId}`);
    ExpressionAttributeValues[':s'] = status;
    ExpressionAttributeNames['#st'] = 'status';

    dbUpdateExpression = `${dbUpdateExpression}, ${status}At = :dd`;
    ExpressionAttributeValues[`:dd`] = new Date().toISOString();
  }

  const notificationPromises: Promise<any>[] = [];

  for (const signer of recipients.signers) {
    console.log('signer is %o', signer);

    const roleName = signer.roleName;

    if (!dbRecipients[roleName]) {
      console.error(`Role ${roleName} not found in the db.`);
      continue;
    }

    const { status: dbSignerStatus, email, name } = dbRecipients[roleName];

    if (signer.status === 'completed' && (roleName === 'client_1' || roleName === 'client_2')) {
      disclosureClients.push({ name, email });
    }

    const signedAt = new Date().toISOString();

    if (signer.status === 'completed' && dbSignerStatus === 'sent') {
      const signerEmail = signer.clientUserId || signer.email;

      console.log(`${signerEmail} has successfully signed`);

      notificationPromises.push(
        notify({
          notificationType: 'SIGNER_SIGNED',
          payload: { envelopeId, templateTitle, templateId, roleName, email, name },
          firmId: firmId as string,
          advisorId: advisorId,
          clientId: clientId,
          changeLevel: ChangeLevel.Client,
          sourceFunction: context.functionName,
        }),
      );

      const update = `#r.#${roleName}.#st = :sval, #r.#${roleName}.#sa = :sa`;

      dbUpdateExpression = dbUpdateExpression ? `${dbUpdateExpression}, ${update}` : `set ${update}`;
      ExpressionAttributeNames['#r'] = 'recipients';
      ExpressionAttributeNames['#st'] = 'status';
      ExpressionAttributeNames[`#${roleName}`] = roleName;
      ExpressionAttributeNames[`#sa`] = 'signedAt';

      ExpressionAttributeValues[`:sa`] = signedAt;
      ExpressionAttributeValues[`:sval`] = signer.status;
    }
  }

  const itemKey = { firmId, id: envelopeId };

  if (dbUpdateExpression) {
    await ddbDocClient.send(
      new UpdateCommand({
        TableName: ENVELOPES_TABLE as string,
        Key: itemKey,
        ExpressionAttributeValues: Object.keys(ExpressionAttributeValues).length ? ExpressionAttributeValues : undefined,
        ExpressionAttributeNames: Object.keys(ExpressionAttributeNames).length ? ExpressionAttributeNames : undefined,
        UpdateExpression: dbUpdateExpression,
      }),
    );
  }

  const isEnvelopeCompleted = dbEnvelope.status === 'sent' && status === 'completed';
  if (isEnvelopeCompleted) {
    notificationPromises.push(
      notify({
        notificationType: 'ENVELOPE_COMPLETED',
        payload: { envelopeId, templateTitle, templateId },
        firmId: firmId as string,
        advisorId: advisorId,
        clientId: clientId,
        changeLevel: ChangeLevel.Client,
        sourceFunction: context.functionName,
      }),
    );
  }

  if (notificationPromises.length) {
    await Promise.all(notificationPromises);
  }

  return formatJSONResponse({ ok: 'ok' }, event);
};
