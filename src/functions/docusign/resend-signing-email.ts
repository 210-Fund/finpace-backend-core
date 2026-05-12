import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { Integrations } from '../../models/integrations';
import { resendSigningEmail } from '../../docusign';
import genericConfig from '../../docusign/bitsy.default.json';
import { DocusignCred } from '../../models/docusign';
import { sendNotificationEmail } from '../../libs/sendgrid';
import { ENVELOPES_TABLE, FIRM_INTEGRATIONS_TABLE, STAGE } from '../../../libs/config';
import { mapDocusignError } from './errors';

const bitsyConfig = genericConfig[STAGE as string];

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const senderName = reqUser['name'];
  const senderEmail = reqUser['email'];
  const sub = reqUser['sub'];

  const { envelopeId, roleName } = event.pathParameters!;

  try {
    const envelope = await ddbDocClient
      .send(
        new GetCommand({
          TableName: ENVELOPES_TABLE as string,
          Key: { firmId, id: envelopeId },
        }),
      )
      .then((res) => res.Item);

    if (!envelope) {
      return sendError(404, { error: 'Envelope does not exists.' });
    }

    const { templateType, status, recipients, advisor, useDocusign = true } = envelope;

    if (status === 'completed') {
      return sendError(409, { error: 'Envelope is already completed.' });
    }

    if (!recipients[roleName!]) {
      return sendError(404, { error: 'No such signer exists.' });
    }

    const recipient = recipients[roleName!];

    if (recipient.role === 'cc') {
      return sendError(400, { error: 'cannot send to this signer (carbon copy)' });
    }

    const currRecipientId = parseInt(recipient.recipientId);

    const pendingSigners = Object.values(recipients).filter(
      (r: any) => r.status !== 'completed' && parseInt(r.recipientId) < currRecipientId,
    );

    if (pendingSigners.length) {
      return sendError(409, { error: 'cannot send to this signer until previous signers have signed' });
    }

    if (!useDocusign) {
      await sendNotificationEmail({
        name: recipient.name,
        email: recipient.email,
        notificationText: `You have been assigned to sign a form by ${senderName}.`,
        firmId,
        advisorId: sub,
        buttonUrl: `/envelopes/${envelopeId}/${recipient.roleName}?userInfo=${Buffer.from(
          JSON.stringify({ email: recipient.email, name: recipient.name }),
        ).toString('base64')}`,
        buttonText: `Sign Now`,
        cc: recipient.roleName === 'client_1' || recipient.roleName === 'client_2' ? [advisor.email || senderEmail] : [],
        sender: {
          name: advisor.name || senderName,
          email: advisor.email || senderEmail,
          id: advisor.id || sub,
        },
        sourceFunction: context.functionName,
      });

      return formatJSONResponse({ message: 'Email sent successfully' }, event);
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
        new GetCommand({
          TableName: FIRM_INTEGRATIONS_TABLE as string,
          Key: { firmId, id: Integrations.docusign },
        }),
      );

      const docusignIntegration = dbRes['Item'];
      if (!docusignIntegration) {
        return sendError(404, { error: 'No docusign integration found for firm (templateType=firm).' });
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

    const res = await resendSigningEmail(credentials, envelopeId!, recipient);
    return formatJSONResponse(res, event);
  } catch (e) {
    const mapped = mapDocusignError(e);
    if (mapped) {
      console.warn('docusign.resendSigningEmail mapped error', {
        fn: 'docusign.resend-signing-email',
        firmId,
        envelopeId,
        roleName,
        errorCode: mapped.payload.errorCode,
      });
      return sendError(mapped.status, mapped.payload);
    }
    console.error('unhandled error while resending signing email', {
      fn: 'docusign.resend-signing-email',
      firmId,
      envelopeId,
      roleName,
      err: (e as Error).message,
    });
    return sendError(500, { error: 'Unable to resend signing email.', errorCode: 'RESEND_FAILED' });
  }
};
