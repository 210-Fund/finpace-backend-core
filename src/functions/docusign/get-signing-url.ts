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

const bitsyConfig = genericConfig[STAGE as string];

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const { envelopeId, roleName } = event.pathParameters!;

  try {
    const envelope = await ddbDocClient
      .send(new GetCommand({ TableName: ENVELOPES_TABLE as string, Key: { firmId, id: envelopeId } }))
      .then((r) => r.Item);

    if (!envelope) {
      return sendError(404, { error: 'Envelope does not exists.' });
    }

    const { templateType, recipients, status } = envelope;

    const recipient = recipients[roleName!];

    if (!recipient) {
      return sendError(404, { error: 'Recipient does not exists.' });
    }

    let preview = true;
    if (status === 'sent') {
      preview = false;
    }
    if (recipient.role === 'cc' && !preview) {
      return sendError(400, {
        error: 'The recipient you have identified is not a valid recipient of the specified envelope.',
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
        return sendError(400, { error: 'firm does not have a docusign integration.' });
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
    if (e.response?.body?.errorCode === 'RECIPIENT_NOT_IN_SEQUENCE' || e.response?.data?.errorCode === 'RECIPIENT_NOT_IN_SEQUENCE') {
      return sendError(400, { error: 'The token for an out of sequence recipient cannot be generated.' });
    }
    console.error('Error while retrieving signing url', e);
    return sendError(500, { error: 'Unable to retrieve signing url' });
  }
};
