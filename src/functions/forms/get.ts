import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { getUserInfo } from '../../../libs/utils';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { FORMS_TABLE } from '../../../libs/config';
import { sendError, formatJSONResponse } from '../../../libs/apiGateway';
import { getEnvelopesForClient, getFormsForClient } from '../docusign/utils';
interface QueryParamaters {
  tableName: string;
  keyCondition: object;
  indexName?: string;
  limit?: number;
  fields?: string[];
  filtersPreparedStatement?: string;
  filtersValues?: object;
}

export const queryItems = async ({
  tableName,
  keyCondition,
  indexName,
  limit = 0,
  fields = [],
  filtersPreparedStatement,
  filtersValues,
}: QueryParamaters): Promise<Record<string, any>[]> => {
  let ExclusiveStartKey;
  const itemKeys = Object.keys(keyCondition);
  const itemParams = {
    TableName: tableName,
    KeyConditionExpression: `${itemKeys.map((_, index) => `#f${index} = :v${index}`).join(' and ')}`,
    ExclusiveStartKey,
    ExpressionAttributeNames: itemKeys.reduce(
      (previousValues, currentValue, index) => ({ ...previousValues, [`#f${index}`]: currentValue }),
      {
        ...fields.reduce((acc, curr) => {
          if (curr.startsWith('#')) {
            return { ...acc, [curr]: curr.substring(1) };
          }

          return acc;
        }, {}),
      },
    ),
    ExpressionAttributeValues: {
      ...itemKeys.reduce(
        (previousValues, currentValue, index) => ({
          ...previousValues,
          [`:v${index}`]: keyCondition[currentValue],
        }),
        { ...filtersValues },
      ),
    },
    FilterExpression: filtersPreparedStatement,
    ScanIndexForward: false,
    ProjectionExpression: fields.length ? fields.join(', ') : undefined,
  };

  if (indexName) {
    itemParams['IndexName'] = indexName;
  }

  const items: Record<string, any>[] = [];
  do {
    const response = await ddbDocClient.send(new QueryCommand(itemParams));
    ExclusiveStartKey = response.LastEvaluatedKey;
    itemParams.ExclusiveStartKey = ExclusiveStartKey;

    if (response.Items?.length) {
      items.push(...(response.Items as any));
    }
  } while (ExclusiveStartKey && items.length < limit);

  return items;
};

const getFormsAndEnvelopesForClient = async (clientId: string): Promise<Record<string, any>[]> => {
  // get all the forms and envelopes for a client
  // then map envelopes to forms if form.envelopeId exists

  const [forms, envelopes] = await Promise.all([getFormsForClient(clientId), getEnvelopesForClient(clientId)]);

  const envelopesMap = envelopes.reduce(
    (acc, envelope) => {
      acc[envelope.id] = envelope;
      return acc;
    },
    {} as Record<string, any>,
  );

  const formsWithEnvelopes = forms.map((form) => {
    const envelope = envelopesMap[form.envelopeId];
    return {
      ...form,
      envelope,
    };
  });

  return formsWithEnvelopes;
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const formId = event.pathParameters?.formId;
  const isAdvisor = reqUser.isAdvisor;
  const isClient = reqUser.isClient;
  const isFirmAdmin = reqUser.isFirmAdmin;
  const isSuperAdmin = reqUser.isSuperAdmin;
  const firmId = reqUser.firmId;
  const sub = reqUser.sub;
  let itemParams = {} as QueryParamaters;

  const { clientId } = event.queryStringParameters || {};

  if (clientId) {
    const items = await getFormsAndEnvelopesForClient(clientId);

    if (isClient) {
      // filter draft status forms for client
      const ret = items.filter((item) => item.currentReviewerRole !== 'client' && item.status === 'draft');
      return formatJSONResponse(ret, event);
    }

    return formatJSONResponse(items, event);
  }

  if (isAdvisor) {
    const advisorId = sub;
    itemParams = {
      tableName: FORMS_TABLE,
      indexName: 'advisorId-id-index',
      keyCondition: { advisorId },
    };
  } else if (isClient) {
    // TODO: this is bad, we should actually add secondInvestorId to the forms table
    // or another trick could be to check reqUser['email'] and see if it matches the client email or secondInvestor email
    const clientId = sub;
    if (formId) {
      itemParams = {
        tableName: FORMS_TABLE,
        keyCondition: { firmId, id: formId },
      };
    } else {
      itemParams = {
        tableName: FORMS_TABLE,
        indexName: 'clientId-id-index',
        keyCondition: { clientId },
      };
    }
  } else if (isFirmAdmin || isSuperAdmin) {
    itemParams = {
      tableName: FORMS_TABLE,
      keyCondition: { firmId },
    };
  }

  if (formId) {
    itemParams.keyCondition['id'] = formId;
  } else {
    itemParams['limit'] = 1200;
    itemParams.fields = [
      'firmId',
      'id',
      'advisorId',
      'clientId',
      'createdAt',
      'currentReviewerRole',
      'clientReviewedPages',
      'advisorReviewedPages',
      'reviewers',
      'dateSent',
      'formTitle',
      'isSigningEvent',
      'isPublic',
      'templateId',
      '#status', // dummy and real to support reserved word and status is a real field,
    ];

    itemParams.filtersPreparedStatement = `#status IN (:draft, :sent, :completed)`;
    itemParams.filtersValues = {
      ':draft': 'draft',
      ':sent': 'sent',
      ':completed': 'completed',
    };
  }

  let items;
  try {
    const response = await queryItems(itemParams);
    if (formId) {
      items = response[0];
      if (!items) {
        return sendError(404, { error: 'Form does not exist' });
      }
    } else {
      items = response;
    }
  } catch (e) {
    console.error('Error while retrieving forms', e);
    return sendError(500, { error: 'Unable to retrieve forms' });
  }
  return formatJSONResponse(items, event);
};
