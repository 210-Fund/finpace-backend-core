import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse } from '../../../libs/apiGateway';
import { ENVELOPES_TABLE } from '../../../libs/config';
import { getEnvelopesForInvestorAndSecondInvestor } from './utils';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);

  const { envelopeId } = event.pathParameters || {};

  const { status } = event.queryStringParameters || {};

  const firmId = reqUser['custom:firmId'];
  const role = reqUser['custom:role'];
  const sub = reqUser['sub'];

  if (envelopeId) {
    const Key = {
      firmId,
      id: envelopeId,
    };

    if (role === 'client' || role === 'advisor') {
      Key[`${role}Id`] = sub;
    }

    const envelope = await ddbDocClient
      .send(
        new GetCommand({
          TableName: ENVELOPES_TABLE as string,
          Key,
        }),
      )
      .then((res) => res.Item);

    return formatJSONResponse(envelope as any, event);
  }

  let FilterExpression;

  if (status) {
    FilterExpression = `#st = :st`;
  } else {
    FilterExpression = `#st <> :st`;
  }

  if (role === 'advisor') {
    const params = {
      TableName: ENVELOPES_TABLE as string,
      IndexName: `advisorId-id-index`,
      KeyConditionExpression: `advisorId = :id`,
      ExpressionAttributeValues: {
        ':id': sub,
        ':st': status || 'created',
      },
      ExpressionAttributeNames: {
        '#st': 'status',
      },
      FilterExpression,
    };
    const res = await ddbDocClient.send(new QueryCommand(params));
    return formatJSONResponse(res.Items as any[], event);
  }

  if (role === 'client') {
    const envelopes = await getEnvelopesForInvestorAndSecondInvestor(sub);
    return formatJSONResponse(envelopes, event);
  }

  const allEnvelopes: any[] = [];

  let LastEvaluatedKey;

  do {
    const res = await ddbDocClient.send(
      new QueryCommand({
        TableName: ENVELOPES_TABLE as string,
        KeyConditionExpression: `firmId = :id`,
        ExpressionAttributeValues: {
          ':id': firmId,
          ':st': status || 'created',
        },
        ExpressionAttributeNames: {
          '#st': 'status',
        },
        FilterExpression,
        ExclusiveStartKey: LastEvaluatedKey,
      }),
    );

    allEnvelopes.push(...(res.Items || []));
    LastEvaluatedKey = res.LastEvaluatedKey;
  } while (LastEvaluatedKey);

  return formatJSONResponse(allEnvelopes as any[], event);
};
