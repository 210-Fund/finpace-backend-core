import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { Integrations } from '../../models/integrations';
import { getRecipientView } from '../../docusign';
import genericConfig from '../../docusign/bitsy.default.json';
import { DocusignCred } from '../../models/docusign';
import { STAGE, ENVELOPES_TABLE, FIRM_INTEGRATIONS_TABLE } from '../../../libs/config';
import { mapDocusignError, TERMINAL_ENVELOPE_STATUSES } from './errors';

const bitsyConfig = genericConfig[STAGE as string];

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const { envelopeId, roleName } = event.pathParameters!;
  const logCtx = { fn: 'docusign.get-signing-url', firmId, envelopeId, roleName };

  try {
    const envelope = await ddbDocClient
      .send(new GetCommand({ TableName: ENVELOPES_TABLE as string, Key: { firmId, id: envelopeId } }))
      .then((r) => r.Item);

    if (!envelope) {
      console.warn('envelope not found', logCtx);
      return sendError(404, { error: 'Envelope does not exist.', errorCode: 'ENVELOPE_NOT_FOUND' });
    }

    const { templateType, recipients, status } = envelope;

    // Short-circuit before calling DocuSign. The DocuSign UI renders "Failed to load"
    // for these states, which is what the incident report described.
    if (status && TERMINAL_ENVELOPE_STATUSES.has(status) && status !== 'completed') {
      console.warn('signing url requested for non-loadable envelope status', { ...logCtx, status });
      return sendError(410, {
        error: `This envelope is ${status} and can no longer be signed. Please request a new envelope.`,
        errorCode: 'ENVELOPE_NOT_LOADABLE',
      });
    }

    const recipient = recipients[roleName!];

    if (!recipient) {
      console.warn('recipient role not found on envelope', logCtx);
      return sendError(404, { error: 'Recipient does not exist on this envelope.', errorCode: 'RECIPIENT_NOT_FOUND' });
    }

    let preview = true;
    if (status === 'sent') {
      preview = false;
    }
    if (recipient.role === 'cc' && !preview) {
      return sendError(400, {
        error: 'The recipient you have identified is not a valid recipient of the specified envelope.',
        errorCode: 'RECIPIENT_IS_CC',
      });
    }

    let credentials: DocusignCred = {
      accountId: bitsyConfig.accountId,
      rsaKey: bitsyConfig.rsaKey,
      clientId: bitsyConfig.clientId,
      impersonatedUserGuid: bitsyConfig.impersonatedUserGuid,
      basePath: bitsyConfig.basePath,
    };

    if (templateType === 'firm') {
      const dbRes = await ddbDocClient.send(
        new GetCommand({ TableName: FIRM_INTEGRATIONS_TABLE as string, Key: { firmId, id: Integrations.docusign } }),
      );
      const docusignIntegration = dbRes['Item'];

      if (!docusignIntegration) {
        console.error('firm template missing docusign integration', logCtx);
        return sendError(400, {
          error: 'This firm does not have a DocuSign integration configured.',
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

    const { name, email, recipientId } = recipient;
    const signingUrl = await getRecipientView(credentials, envelopeId!, preview, {
      name,
      email,
      recipientId,
      firmId,
      roleName,
    });
    return formatJSONResponse(signingUrl, event);
  } catch (e) {
    const mapped = mapDocusignError(e);
    if (mapped) {
      console.warn('docusign.getRecipientView mapped error', { ...logCtx, errorCode: mapped.payload.errorCode });
      return sendError(mapped.status, mapped.payload);
    }
    console.error('unhandled error while retrieving signing url', { ...logCtx, err: (e as Error).message });
    return sendError(500, { error: 'Unable to retrieve signing url.', errorCode: 'SIGNING_URL_FAILED' });
  }
};
