import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { v4 as uuidv4 } from 'uuid';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { ActivityType, logActivity } from '../advisors/ledger';
import { postFormCreationEvent } from '../../../libs/pub';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FORMS_TABLE, CLIENTS_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const { form } = JSON.parse(event.body!);

  const firmId = reqUser.firmId;

  const isAuthorized = reqUser.isSuperAdmin || reqUser.isFirmAdmin || reqUser.isAdvisor;
  if (!isAuthorized) {
    return sendError(403, { error: 'User is not an admin in this Firm' });
  }

  const client = await ddbDocClient
    .send(
      new GetCommand({
        TableName: CLIENTS_TABLE as string,
        Key: { firmId, id: form.clientId },
      }),
    )
    .then((res) => res.Item);

  if (!client) {
    return sendError(404, { error: 'Client not found' });
  }

  const itemInfo = {
    firmId,
    id: uuidv4(),
  };
  const itemParams = {
    TableName: FORMS_TABLE as string,
    Item: { ...form, ...itemInfo },
  };

  try {
    await Promise.all([
      ddbDocClient.send(new PutCommand(itemParams)),
      postFormCreationEvent({
        firmId,
        templateId: form.templateId || form.compositeTemplates?.[0]?.templateId,
        formId: itemInfo.id,
        clientId: form.clientId,
        advisorId: form.advisorId,
      }),
      logActivity({
        firmId,
        advisorId: form.advisorId,
        description: `Form created for ${client.name} by ${reqUser.name}`,
        details: {
          formId: itemInfo.id,
          clientId: form.clientId,
          templateId: form.templateId,
          formTitle: form.formTitle,
          clientName: client.name,
          clientEmail: client.email,
        },
        type: ActivityType.FORM_CREATED,
      }),
    ]);
    // we don't notify when a form is created in draft status
  } catch (e) {
    console.error('Error while creating form', e);
    return sendError(500, { error: 'Unable to create form' });
  }
  return formatJSONResponse(itemParams['Item'], event);
};
