import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import mapShortKit from './map-models.json';
import custodialAdvantage from './custodial-models.json';
import mbd from './mbd.json';
import platinum from './platinum.json';

const models = {
  mapShortKit,
  custodialAdvantage,
  mbd,
  platinum,
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const { filter, model } = event.queryStringParameters || {};

  if (!model || !['mapShortKit', 'custodialAdvantage', 'mbd', 'platinum'].includes(model)) {
    return sendError(400, {
      error: 'model (mapShortKit or custodialAdvantage or mbd or platinum) should be passed in query params.',
    });
  }

  if (!filter) {
    return formatJSONResponse([], event);
  }

  const filterLowerCase = filter.toLowerCase();
  return formatJSONResponse(
    models[model]
      .filter(
        (m) =>
          m.FundName.toLowerCase().includes(filterLowerCase) ||
          m.FundFamily.toLowerCase().includes(filterLowerCase) ||
          m.Symbol.toLowerCase().includes(filterLowerCase),
      )
      .map((fm) => ({
        label: fm.FundName,
        value: fm.Symbol,
        fullName: `${fm.Symbol} - ${fm.FundName}`,
        type: fm.type || 'fund',
      })),
    event,
  );
};
