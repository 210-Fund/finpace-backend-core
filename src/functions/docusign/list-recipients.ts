import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { Integrations } from '../../models/integrations';
import { listRecipients } from '../../docusign';
import genericConfig from '../../docusign/bitsy.default.json';
import { DocusignCred } from '../../models/docusign';
import { STAGE, ENVELOPES_TABLE, FIRM_INTEGRATIONS_TABLE } from '../../../libs/config';

const bitsyConfig = genericConfig[STAGE!];

// NOTE: This is not being called by serverless, it's better to leave it here in case we would like to get the recipients directly from docusign.
// list-db-recipients is attached to serverless.

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const { envelopeId } = event.pathParameters!;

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

    let credentials: DocusignCred = {
      accountId: bitsyConfig.accountId,
      rsaKey: bitsyConfig.rsaKey,
      clientId: bitsyConfig.clientId,
      impersonatedUserGuid: bitsyConfig.impersonatedUserGuid,
      basePath: bitsyConfig.basePath,
    };

    const { templateType } = envelope;

    if (templateType === 'firm') {
      const dbRes = await ddbDocClient.send(
        new GetCommand({
          TableName: FIRM_INTEGRATIONS_TABLE as string,
          Key: { firmId, id: Integrations.docusign },
        }),
      );

      const docusignIntegration = dbRes['Item'];

      if (!docusignIntegration) {
        return sendError(404, { error: 'Firm integration does not exist.' });
      }

      const { accountId, rsaKey, clientId, impersonatedUserGuid, useBitsyDocusignAccount, basePath } = docusignIntegration;
      console.info('Found firm integration...');

      credentials = {
        accountId: useBitsyDocusignAccount ? bitsyConfig.accountId : accountId,
        rsaKey: useBitsyDocusignAccount ? bitsyConfig.rsaKey : rsaKey,
        clientId: useBitsyDocusignAccount ? bitsyConfig.clientId : clientId,
        impersonatedUserGuid: useBitsyDocusignAccount ? bitsyConfig.impersonatedUserGuid : impersonatedUserGuid,
        basePath: useBitsyDocusignAccount ? bitsyConfig.basePath : basePath,
      };
    }

    const recipients = await listRecipients(credentials, envelopeId!);
    return formatJSONResponse(recipients, event);
  } catch (e) {
    console.error('Error while retrieving templates', e);
    return sendError(500, { error: 'Unable to retrieve templates' });
  }
};
