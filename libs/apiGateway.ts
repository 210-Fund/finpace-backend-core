import dotenv from 'dotenv';
import { STAGE } from './config';

const stageUrlMap = {
  dev: 'dev.finpace.app',
  prod: 'finpace.app',
};

const whiteLabelledFirms = {
  GWN: 'https://gwnforms.com',
  xypn: 'https://forms.xypnsapphire.com',
  atlanticwp: 'https://data.atlanticwp.com',
};

const ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'https://gwnforms.com',
  'https://finpace.app',
  'https://finpace.com',
  'https://dev.finpace.app',
  'https://staging.finpace.app',
];

export const formatJSONResponse = (response: Record<string, unknown> | Array<Record<string, unknown>>, event?: any) => {
  const forwardedHost = event?.headers?.['x-forwarded-host'];
  const origin = event?.headers?.origin || (forwardedHost && `https://${forwardedHost}`);

  let headers;

  console.log('origin:', origin);

  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': true,
    };
  } else {
    console.log('unmatched origin', origin);
    headers = {
      'Access-Control-Allow-Origin': '*',
    };
  }

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify(response),
  };
};

export const formatFunctionResponse = (response: Record<string, unknown> | Array<Record<string, unknown>>) => {
  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
};

export const sendFunctionError = (statusCode: number, response: Record<string, unknown> | Array<Record<string, unknown>>) => {
  return {
    statusCode,
    body: JSON.stringify(response),
  };
};

export const sendError = (statusCode: number, response: Record<string, unknown> | Array<Record<string, unknown>>) => {
  return {
    statusCode,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Credentials': true,
    },
    body: JSON.stringify(response),
  };
};

export const redirect = (location: string, statusCode = 302) => {
  return {
    statusCode,
    headers: {
      Location: location,
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Credentials': true,
    },
    body: JSON.stringify({}),
  };
};

export const getFrontendBaseUrl = (firmId?: string): string => {
  if (process.env.IS_OFFLINE) {
    return 'http://localhost:3000';
  }

  if (firmId && whiteLabelledFirms[firmId]) {
    return whiteLabelledFirms[firmId];
  }

  const stg = STAGE as string;
  return `https://${stageUrlMap[stg]}`;
};

export const getBaseUrl = (useNgrok = false, firmId: string = ''): string => {
  if (process.env.IS_OFFLINE) {
    dotenv.config();
    const ngrokUrl = process.env.NGROK_API_GATEWAY;
    return useNgrok && ngrokUrl ? `${ngrokUrl}/dev` : 'http://localhost:4000/dev';
  }

  const stg = STAGE as string;

  if (firmId && whiteLabelledFirms[firmId]) {
    return `${whiteLabelledFirms[firmId]}/${stg}/api`;
  }

  return `https://${stageUrlMap[stg]}/${stg}/api`;
};
