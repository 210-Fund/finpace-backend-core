import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { Integrations } from '../../models/integrations';
import { listTemplateTabs } from '../../docusign';
import genericConfig from '../../docusign/bitsy.default.json';
import { FIRM_INTEGRATIONS_TABLE, STAGE } from '../../../libs/config';

const bitsyConfig = genericConfig[STAGE!];

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];

  const { templateType, templateId } = event.pathParameters!;

  try {
    if (templateType === 'firm') {
      const dbRes = await ddbDocClient.send(
        new GetCommand({
          TableName: FIRM_INTEGRATIONS_TABLE as string,
          Key: { firmId, id: Integrations.docusign },
        }),
      );
      const docusignIntegration = dbRes['Item'];

      if (!docusignIntegration) {
        return sendError(404, { error: 'firm does not have a docusign integration.' });
      }

      const { accountId, rsaKey, clientId, impersonatedUserGuid, useBitsyDocusignAccount, basePath } = docusignIntegration;

      if (useBitsyDocusignAccount) {
        return sendError(409, { error: `Firm is using Bitsy's docusign account, so template type can not be 'firm'` });
      }

      const res = await listTemplateTabs(
        {
          accountId,
          rsaKey,
          clientId,
          impersonatedUserGuid,
          basePath,
        },
        templateId!,
      );

      return formatJSONResponse(res, event);
    }

    const res = await listTemplateTabs(
      {
        accountId: bitsyConfig.accountId,
        rsaKey: bitsyConfig.rsaKey,
        clientId: bitsyConfig.clientId,
        impersonatedUserGuid: bitsyConfig.impersonatedUserGuid,
        basePath: bitsyConfig.basePath,
      },
      templateId!,
    );

    return formatJSONResponse(res, event);
  } catch (e) {
    console.error('Error while retrieving templates', e);
    return sendError(500, { error: 'Unable to retrieve templates' });
  }
};
