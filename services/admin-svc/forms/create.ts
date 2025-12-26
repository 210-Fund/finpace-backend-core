import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { v4 as uuidv4 } from 'uuid';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { FORMS_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const { form } = JSON.parse(event.body!);

  const firmId = reqUser.firmId;

  const isAuthorized = reqUser.isSuperAdmin;
  if (!isAuthorized) {
    return sendError(403, { error: 'User is not an admin in this Firm' });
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
    await Promise.all([ddbDocClient.send(new PutCommand(itemParams))]);
    // we don't notify when a form is created in draft status
  } catch (e) {
    console.error('Error while creating form', e);
    return sendError(500, { error: 'Unable to create form' });
  }
  return formatJSONResponse(itemParams['Item'], event);
};
