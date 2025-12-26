import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { Integrations } from '../../models/integrations';
import { getRecipientTabs } from '../../docusign';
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
      .then((res) => res.Item);

    if (!envelope) {
      return sendError(404, { error: 'Envelope does not exists.' });
    }

    const { templateType, recipients } = envelope;

    const recipient = recipients[roleName!];

    if (!recipient) {
      return sendError(404, { error: 'Recipient does not exists.' });
    }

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

    const tabs = await getRecipientTabs(credentials, envelopeId!, recipient.recipientId);
    return formatJSONResponse(tabs, event);
  } catch (e) {
    console.error('Error while retrieving tabs', e);
    return sendError(500, { error: 'Unable to retrieve tabs' });
  }
};
