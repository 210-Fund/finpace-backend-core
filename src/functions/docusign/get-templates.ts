import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { Integrations } from '../../models/integrations';
import { listTemplates } from '../../docusign';
import genericConfig from '../../docusign/bitsy.default.json';
import { FIRM_INTEGRATIONS_TABLE, STAGE } from '../../../libs/config';

const bitsyConfig = genericConfig[STAGE as string];

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];

  try {
    const docusignIntegration = await ddbDocClient
      .send(new GetCommand({ TableName: FIRM_INTEGRATIONS_TABLE as string, Key: { firmId, id: Integrations.docusign } }))
      .then((res) => res.Item);

    const promises: any[] = [
      listTemplates(
        {
          accountId: bitsyConfig.accountId,
          rsaKey: bitsyConfig.rsaKey,
          clientId: bitsyConfig.clientId,
          impersonatedUserGuid: bitsyConfig.impersonatedUserGuid,
          basePath: bitsyConfig.basePath,
        },
        bitsyConfig.defaultFolderId,
      ),
    ];

    let isBitsyTemplate = false;
    if (docusignIntegration) {
      const { accountId, rsaKey, clientId, impersonatedUserGuid, folderId, useBitsyDocusignAccount, basePath } = docusignIntegration;
      console.info('Found firm integration, fetching firm templates as well...');

      if (useBitsyDocusignAccount) {
        isBitsyTemplate = true;
      }

      promises.push(
        listTemplates(
          {
            accountId: isBitsyTemplate ? bitsyConfig.accountId : accountId,
            rsaKey: isBitsyTemplate ? bitsyConfig.rsaKey : rsaKey,
            clientId: isBitsyTemplate ? bitsyConfig.clientId : clientId,
            impersonatedUserGuid: isBitsyTemplate ? bitsyConfig.impersonatedUserGuid : impersonatedUserGuid,
            basePath: isBitsyTemplate ? bitsyConfig.basePath : basePath,
          },
          folderId,
        ),
      );
    }

    const [bitsyTemplates, firmTemplates = []] = await Promise.all(promises);

    if (isBitsyTemplate) {
      return formatJSONResponse(
        {
          bitsy: [...bitsyTemplates, ...firmTemplates],
          firm: [],
        },
        event,
      );
    }

    return formatJSONResponse(
      {
        bitsy: bitsyTemplates,
        firm: firmTemplates || [],
      },
      event,
    );
  } catch (e) {
    if (e.response?.body?.errorCode === 'INVALID_USERID' || e.response?.data?.errorCode === 'INVALID_USERID') {
      return sendError(400, { error: 'Please check your docusign integration. Invalid UserId.' });
    }

    console.error('Error while retrieving templates', e);
    return sendError(500, { error: `Unable to retrieve templates ${e.response?.body?.errorCode || e.response?.data?.errorCode}` });
  }
};
