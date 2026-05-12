import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { Integrations } from '../../models/integrations';
import { getUserInfo } from '../../../libs/utils';
import { DocusignCred } from '../../models/docusign';
import genericConfig from '../../docusign/bitsy.default.json';
import { markComplete, voidEnvelope } from '../../docusign';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { sendSigningEmailtoNextRecipientForDocubuild } from './create-envelope-v2';
import { CDN, ENVELOPES_TABLE, FIRM_INTEGRATIONS_TABLE, STAGE } from '../../../libs/config';
import { savePdfForEnvelope } from './download-document';
import { notify, ChangeLevel, postEnvelopeProcessingEvent } from '../../../libs/pub';
import { mapDocusignError } from './errors';

const bitsyConfig = genericConfig[STAGE as string];

const getEnvelope = async (envelopeId, role, firmId, sub) => {
  if (role === 'advisor') {
    return ddbDocClient
      .send(
        new QueryCommand({
          TableName: ENVELOPES_TABLE as string,
          IndexName: `advisorId-id-index`,
          KeyConditionExpression: `advisorId = :sub and #id = :envelopeId`,
          ExpressionAttributeValues: {
            ':sub': sub,
            ':envelopeId': envelopeId,
          },
          ExpressionAttributeNames: {
            '#id': 'id',
          },
        }),
      )
      .then((r) => r.Items?.[0]);
  }

  return ddbDocClient
    .send(
      new GetCommand({
        TableName: ENVELOPES_TABLE as string,
        Key: {
          firmId,
          id: envelopeId,
        },
      }),
    )
    .then((r) => r.Item);
};

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  console.info('Update Envelope Event: %o', event);
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const role = reqUser['custom:role'];
  const sub = reqUser['sub'];

  const sourceIp = event.requestContext.identity.sourceIp;

  const { envelopeId } = event.pathParameters!;

  const envelope = await getEnvelope(envelopeId, role, firmId, sub);

  if (!envelope) {
    return sendError(404, { error: 'Envelope not found' });
  }

  const {
    signingEventType,
    templateType,
    recipients,
    advisor,
    client,
    formTitle,
    status: dbStatus,
    useDocusign = true,
    deliveryMethod,
    formId,
    templateId,
  } = envelope;
  const payload = JSON.parse(event.body as string);
  const { status, voidReason, recipients: updatedRecipients } = payload;
  const now = new Date().toISOString();

  if (dbStatus !== 'sent') {
    return sendError(400, { error: 'Only envelopes in the sent state can be updated.' });
  }

  if (status === 'cancelled' && !voidReason) {
    return sendError(400, { error: 'voidReason is required while cancelling the envelope.' });
  }

  if (!useDocusign) {
    const updatedItem = {};

    const r = Object.values(updatedRecipients || {});

    const pendingSigners = r
      .filter((r: any) => r.status !== 'completed' && r.role !== 'cc')
      .sort((a: any, b: any) => parseInt(a.recipientId) - parseInt(b.recipientId));

    let isFormCompleted = status === 'completed';
    if (r.length && pendingSigners.length === 0) {
      updatedItem['status'] = 'completed';
      updatedItem['completedAt'] = now;
      isFormCompleted = true;
      // set status of 'cc' recipients to 'completed'
      r.forEach((recipient: any) => {
        if (recipient.role === 'cc') {
          recipient.status = 'completed';
          recipient.signedAt = now;
        }
      });
    }

    // if signer's status is 'completed' and 'signedAt' is set, and sourceIp is not set, set it to the current sourceIp
    r.forEach((recipient: any) => {
      if (recipient.status === 'completed' && recipient.signedAt && !recipient.sourceIp) {
        recipient.sourceIp = sourceIp;
      }
    });

    if (r.length) {
      updatedItem['recipients'] = updatedRecipients;
    }

    if (!r.length && status === 'completed') {
      // set status to completed for all the recipients if not already set to completed
      let isModified = false;

      Object.values(recipients || {}).forEach((recipient: any) => {
        if (recipient.status !== 'completed' && recipient.role !== 'cc') {
          recipient.status = 'completed';
          recipient.signedAt = now;
          isModified = true;
        }
      });

      if (isModified) {
        updatedItem['recipients'] = recipients;
      }
    }

    if (status === 'cancelled') {
      updatedItem['status'] = 'cancelled';
      updatedItem['cancelledAt'] = now;
      updatedItem['voidReason'] = voidReason;
    }

    if (status === 'completed') {
      updatedItem['status'] = 'completed';
      updatedItem['completedAt'] = now;
    }

    let pdfKey;
    if (updatedItem['recipients'] && signingEventType === 'finpaceSign') {
      pdfKey = `public/firms/${firmId}/envelopes/${envelopeId}/pdfs/document-${Date.now()}.pdf`;
      updatedItem['pdfUrl'] = `${CDN}/${pdfKey}`;
    }

    const updatedEnv = await updateItem(ENVELOPES_TABLE as string, { firmId, id: envelopeId }, [], updatedItem, true, {
      statement: 'attribute_exists(id)',
    });

    const promises: Promise<any>[] = [
      notify({
        notificationType: `ENVELOPE_${status.toUpperCase()}`,
        payload: { envelopeId },
        firmId,
        advisorId: advisor.id,
        clientId: client.id,
        changeLevel: ChangeLevel.Client,
        sourceFunction: context.functionName,
      }),
    ];

    if (pdfKey) {
      promises.push(savePdfForEnvelope(firmId, advisor.id, client.id, formId, templateId, envelopeId, pdfKey));
    }

    if (deliveryMethod === 'email' && status !== 'cancelled') {
      promises.push(
        sendSigningEmailtoNextRecipientForDocubuild({
          firmId,
          envelopeId,
          formTitle,
          advisorId: advisor.id,
          recipients: updatedRecipients || recipients,
          senderEmail: advisor.email,
          senderName: advisor.name,
        }),
      );
    }

    if (isFormCompleted) {
      promises.push(
        postEnvelopeProcessingEvent({
          type: 'docubuild',
          envelopeId,
          firmId,
          templateId,
          formId,
          advisor,
          client,
          signingEventType,
          recipients: updatedRecipients || recipients,
          status,
          isManualCompletion: status === 'completed',
          // disclosureDocuments: [] // we need this if template has disclosure documents options to be sent with envelope
          // we can add them as an attachment in the email along with main pdf
        }),
      );
    }

    const settled = await Promise.allSettled(promises);
    settled.forEach((r, i) => {
      if (r.status === 'rejected') {
        console.error('docubuild update-envelope side effect rejected', {
          fn: 'docusign.update-envelope',
          firmId,
          envelopeId,
          index: i,
          err: (r.reason as Error)?.message,
        });
      }
    });
    return formatJSONResponse(updatedEnv!, event);
  }

  if (role === 'client') {
    return sendError(403, { error: 'Operation only allowed for firm-admins and advisors.' });
  }

  if (!['completed', 'cancelled'].includes(status)) {
    return sendError(400, { error: 'Envelope status can only be completed, or cancelled' });
  }

  let credentials: DocusignCred = {
    accountId: bitsyConfig.accountId,
    rsaKey: bitsyConfig.rsaKey,
    clientId: bitsyConfig.clientId,
    impersonatedUserGuid: bitsyConfig.impersonatedUserGuid,
    brandId: bitsyConfig.defaultBrandId,
    basePath: bitsyConfig.basePath,
  };

  if (templateType === 'firm') {
    const docusignIntegration = await ddbDocClient
      .send(
        new GetCommand({
          TableName: FIRM_INTEGRATIONS_TABLE as string,
          Key: {
            firmId,
            id: Integrations.docusign,
          },
        }),
      )
      .then((res) => res['Item']);

    if (!docusignIntegration) {
      return sendError(400, { error: 'Docusign integration not found for templateType firm.' });
    }

    const { accountId, rsaKey, clientId, impersonatedUserGuid, brandId, basePath } = docusignIntegration;
    console.info('Found firm integration...');

    credentials = {
      accountId,
      rsaKey,
      clientId,
      impersonatedUserGuid,
      brandId,
      basePath,
    };
  }

  const pendingSigners = Object.values(recipients).filter((r: any) => r.status === 'sent' && r.role === 'signer');

  try {
    if (status === 'completed') {
      await markComplete(credentials, envelopeId!, pendingSigners);
    } else if (status === 'cancelled') {
      await voidEnvelope(credentials, envelopeId!, voidReason);
    }

    const [updatedEnv] = await Promise.all([
      updateItem(ENVELOPES_TABLE as string, { firmId, id: envelopeId }, [], { status, [`${status}At`]: now, overridden: true }, true, {
        statement: 'attribute_exists(id)',
      }),
      notify({
        notificationType: `ENVELOPE_${status.toUpperCase()}`,
        payload: { envelopeId },
        firmId,
        advisorId: advisor.id,
        clientId: client.id,
        changeLevel: ChangeLevel.Client,
        sourceFunction: context.functionName,
      }),
    ]);

    return formatJSONResponse(updatedEnv!, event);
  } catch (err) {
    const docusignError = err.response?.body?.errorCode || err.response?.data?.errorCode;
    if (docusignError === 'ENVELOPE_INVALID_STATUS' || docusignError === 'ENVELOPE_CANNOT_VOID_INVALID_STATE') {
      await updateItem(
        ENVELOPES_TABLE as string,
        { firmId, id: envelopeId },
        [],
        { status: 'cancelled', cancelledAt: now, overridden: true },
        true,
        {
          statement: 'attribute_exists(id)',
        },
      );
      return formatJSONResponse({ status: 'cancelled', message: 'Envelope has been canceled.' }, event);
    }

    const mapped = mapDocusignError(err);
    if (mapped) {
      console.warn('docusign update-envelope mapped error', {
        fn: 'docusign.update-envelope',
        firmId,
        envelopeId,
        status,
        errorCode: mapped.payload.errorCode,
      });
      return sendError(mapped.status, mapped.payload);
    }
    console.error('unhandled error while updating envelope', {
      fn: 'docusign.update-envelope',
      firmId,
      envelopeId,
      status,
      err: (err as Error).message,
    });
    return sendError(err?.response?.status || 500, {
      error: err.response?.body?.message || err.response?.data?.message || err.message,
      errorCode: 'UPDATE_ENVELOPE_FAILED',
    });
  }
};
