import { cloneDeep } from 'lodash';
import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo, removeEmptyKeys } from '../../../libs/utils';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { createNotifications } from '../../libs/createFormNotifications';
import { sendError, formatJSONResponse } from '../../../libs/apiGateway';
import { FORMS_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const { form } = JSON.parse(event.body!);
  const { formId } = event.pathParameters!;
  const { firmId, sub, role } = reqUser;
  const itemKey = { firmId, id: formId };
  const disallowedAttributes = ['id', 'firmId', 'advisorId', 'clientId'];

  try {
    const originalItemResponse = await ddbDocClient.send(new GetCommand({ TableName: FORMS_TABLE as string, Key: itemKey }));
    const originalItem = originalItemResponse['Item'];

    if (!originalItem) {
      return sendError(404, { error: 'requested form does not exists.' });
    }

    const { clientId, advisorId } = originalItem;
    // const isClientOwner = clientId === sub;
    // TODO: because secondInvestor might also be able to update the form, we need to check if the user is the client or the secondInvestor
    // for now we are allowing any client to update the form, this is bad and needs to be fixed
    const isClientOwner = role === 'client';
    const isAdvisorOwner = advisorId === sub;
    const isFirmAdmin = role === 'firm-admin';
    const isAuthorizedToUpdate = isFirmAdmin || isAdvisorOwner || isClientOwner;

    if (!isAuthorizedToUpdate) {
      return sendError(403, { error: 'User is not authorized to update this form' });
    }

    removeEmptyKeys(form);

    form.updatedAt = new Date().toISOString();

    const clonedForm = cloneDeep(form);

    const item = await updateItem(FORMS_TABLE as string, itemKey, disallowedAttributes, clonedForm, true);
    await createNotifications({
      originalItem,
      updatedItem: cloneDeep({ ...item, reviewers: form.reviewers || item?.reviewers }),
    });
    return formatJSONResponse({ ...item, reviewers: form.reviewers || item?.reviewers }, event);
  } catch (e) {
    console.error('error while updating firm', e);
    return sendError(500, { error: `Unable to update form: ${e.message}` });
  }
};
