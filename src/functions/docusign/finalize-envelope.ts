import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { Integrations } from '../../models/integrations';
import { updateEnvelope } from '../../docusign';
import genericConfig from '../../docusign/bitsy.default.json';
import { DocusignCred } from '../../models/docusign';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { sendSigningEmailtoNextRecipientForDocubuild } from './create-envelope-v2';
import { ActivityType, logActivity } from '../advisors/ledger';
import { postEnvelopeProcessingEvent } from '../../../libs/pub';
import { STAGE, ENVELOPES_TABLE, FIRM_INTEGRATIONS_TABLE } from '../../../libs/config';
import { mapDocusignError, TERMINAL_ENVELOPE_STATUSES } from './errors';

const bitsyConfig = genericConfig[STAGE as string];

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const sub = reqUser['sub'];
  const { envelopeId } = event.pathParameters!;
  const payload = JSON.parse(event.body as string);
  const logCtx = { fn: 'docusign.finalize-envelope', firmId, advisorId: sub, envelopeId };

  try {
    const envelope = await ddbDocClient
      .send(new GetCommand({ TableName: ENVELOPES_TABLE as string, Key: { firmId, id: envelopeId } }))
      .then((res) => res.Item);

    if (!envelope) {
      console.warn('envelope not found', logCtx);
      return sendError(404, { error: 'Envelope does not exist.', errorCode: 'ENVELOPE_NOT_FOUND' });
    }

    const { templateType, status, recipients, previewPayload, advisor, useDocusign = true, formTitle } = envelope;

    payload.recipients = recipients;

    if (status === 'sent') {
      return sendError(409, { error: 'Envelope is already finalized.', errorCode: 'ENVELOPE_ALREADY_FINALIZED' });
    }

    // Block finalize against terminal states. Without this guard, a stale advisor
    // tab could re-finalize a voided envelope and the client would receive a link
    // that DocuSign renders as "Failed to load" — the JoAnn/Chris Ann symptom.
    if (status && TERMINAL_ENVELOPE_STATUSES.has(status)) {
      console.warn('finalize attempted on terminal envelope', { ...logCtx, status });
      return sendError(409, {
        error: `Cannot finalize envelope in status "${status}". Create a new envelope instead.`,
        errorCode: 'ENVELOPE_NOT_LOADABLE',
      });
    }

    if (useDocusign) {
      let credentials: DocusignCred = {
        accountId: bitsyConfig.accountId,
        rsaKey: bitsyConfig.rsaKey,
        clientId: bitsyConfig.clientId,
        impersonatedUserGuid: bitsyConfig.impersonatedUserGuid,
        basePath: bitsyConfig.basePath,
      };

      if (templateType === 'firm') {
        const docusignIntegration = await ddbDocClient
          .send(new GetCommand({ TableName: FIRM_INTEGRATIONS_TABLE as string, Key: { firmId, id: Integrations.docusign } }))
          .then((res) => res.Item);
        if (!docusignIntegration) {
          console.error('firm template missing docusign integration', logCtx);
          return sendError(400, {
            error: 'Template type is firm but the firm has no DocuSign integration configured.',
            errorCode: 'FIRM_DOCUSIGN_INTEGRATION_MISSING',
          });
        }

        const { accountId, rsaKey, clientId, impersonatedUserGuid, basePath } = docusignIntegration;
        console.info('docusign integration resolved', { ...logCtx, source: 'firm' });

        credentials = {
          accountId,
          rsaKey,
          clientId,
          impersonatedUserGuid,
          basePath,
        };
      }

      try {
        await updateEnvelope(credentials, envelopeId!);
      } catch (err) {
        const mapped = mapDocusignError(err);
        if (mapped) {
          console.warn('docusign.updateEnvelope mapped error', { ...logCtx, errorCode: mapped.payload.errorCode });
          return sendError(mapped.status, mapped.payload);
        }
        throw err;
      }
    } else if (!useDocusign && payload.deliveryMethod === 'email') {
      // Docubuild path: emails are sent below, AFTER the DB status flip, so a status-write
      // failure does not result in clients receiving links to envelopes that the system
      // still considers a draft.
    }

    // Flip the envelope to "sent" BEFORE we trigger any downstream email / SNS / EventBridge
    // fanout. If the flip fails for any reason we surface that to the caller without
    // emailing the recipients. The DocuSign updateEnvelope above is unfortunately not
    // reversible — once invoked, DocuSign will send its own emails regardless. The
    // mitigation for that side of the race is in update-envelope.ts (cancel path) and the
    // frontend's reconciliation logic.
    let updated;
    try {
      updated = await updateItem(
        ENVELOPES_TABLE as string,
        { firmId, id: envelopeId },
        [],
        {
          deliveryMethod: payload.deliveryMethod,
          sentAt: new Date().toISOString(),
          status: 'sent',
          previewPayload: null,
        },
        true,
      );
    } catch (err) {
      console.error('failed to flip envelope status to sent after docusign update', {
        ...logCtx,
        err: (err as Error).message,
      });
      return sendError(500, {
        error: 'Envelope status update failed. Support has been notified.',
        errorCode: 'ENVELOPE_STATUS_FLIP_FAILED',
      });
    }

    // Side-effect fanout: Docubuild email + activity log + post-envelope event.
    // These are run AFTER the durable status flip; their failures must not be reported
    // to the advisor as a finalize failure (the envelope is now legitimately sent).
    // We log each failure individually so support can replay just the failed piece.
    const fanoutResults = await Promise.allSettled([
      !useDocusign && payload.deliveryMethod === 'email'
        ? sendSigningEmailtoNextRecipientForDocubuild({
            firmId,
            formTitle,
            envelopeId,
            advisorId: sub,
            recipients,
            senderEmail: advisor.email,
            senderName: advisor.name,
          })
        : Promise.resolve(),
      logActivity({
        firmId,
        advisorId: sub,
        description: 'Envelope finalized',
        details: { envelopeId, status: 'sent' },
        type: ActivityType.ENVELOPE_UPDATED,
      }),
      postEnvelopeProcessingEvent({ ...previewPayload, formTitle, envelopeId, firmId }),
    ]);

    const fanoutNames = ['docubuildEmail', 'activityLog', 'postEnvelopeEvent'];
    fanoutResults.forEach((r, i) => {
      if (r.status === 'rejected') {
        console.error('post-finalize fanout step rejected', {
          ...logCtx,
          step: fanoutNames[i],
          err: (r.reason as Error)?.message,
        });
      }
    });

    return formatJSONResponse(updated!, event);
  } catch (e) {
    console.error('unhandled error while finalizing envelope', { ...logCtx, err: (e as Error).message });
    return sendError(500, { error: 'Unexpected error while finalizing envelope.', errorCode: 'FINALIZE_FAILED' });
  }
};
