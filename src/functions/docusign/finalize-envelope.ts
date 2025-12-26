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

const bitsyConfig = genericConfig[STAGE as string];

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const sub = reqUser['sub'];
  const { envelopeId } = event.pathParameters!;
  const payload = JSON.parse(event.body as string);

  try {
    const envelope = await ddbDocClient
      .send(new GetCommand({ TableName: ENVELOPES_TABLE as string, Key: { firmId, id: envelopeId } }))
      .then((res) => res.Item);

    if (!envelope) {
      return sendError(404, { error: 'Envelope does not exists.' });
    }

    const { templateType, status, recipients, previewPayload, advisor, useDocusign = true, formTitle } = envelope;

    payload.recipients = recipients;

    if (status === 'sent') {
      return sendError(409, { error: 'Envelope is already finalized.' });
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
          console.error('Template type is firm but integration not found');
          return sendError(400, { error: 'Template type is firm but integration not found.' });
        }

        const { accountId, rsaKey, clientId, impersonatedUserGuid, basePath } = docusignIntegration;
        console.info('Found firm integration...');

        credentials = {
          accountId,
          rsaKey,
          clientId,
          impersonatedUserGuid,
          basePath,
        };
      }

      await updateEnvelope(credentials, envelopeId!);
    } else if (!useDocusign && payload.deliveryMethod === 'email') {
      // send email using sendgrid to the eligible recipients
      await sendSigningEmailtoNextRecipientForDocubuild({
        firmId,
        formTitle,
        envelopeId,
        advisorId: sub,
        recipients,
        senderEmail: advisor.email,
        senderName: advisor.name,
      });
    }

    const [res] = await Promise.all([
      updateItem(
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
      ),
      logActivity({
        firmId,
        advisorId: sub,
        description: 'Envelope finalized',
        details: { envelopeId, status: 'sent' },
        type: ActivityType.ENVELOPE_UPDATED,
      }),
      postEnvelopeProcessingEvent({ ...previewPayload, formTitle, envelopeId, firmId }),
    ]);

    // notify advisor, firm-admin and client maybe
    return formatJSONResponse(res!, event);
  } catch (e) {
    console.error('Error while finalizing envelope', e);
    return sendError(500, { error: 'Error while finalizing envelope' });
  }
};
