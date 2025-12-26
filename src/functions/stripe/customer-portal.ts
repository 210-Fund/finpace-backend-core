import { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import Stripe from 'stripe';
import { formatJSONResponse, getFrontendBaseUrl, sendError } from '../../../libs/apiGateway';
import { getUserInfo } from '../../../libs/utils';
import { STRIPE_TOKEN } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  console.log('event', event);
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];

  const { customerId, returnUrl } = JSON.parse(event.body as string);

  //Validations
  if (!customerId) {
    return sendError(400, { error: 'The function must be called with customerId' });
  }

  //Create instance of Stripe
  const stripe = new Stripe(STRIPE_TOKEN as string, {
    apiVersion: '2023-10-16',
  });

  try {
    const session: any = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl || getFrontendBaseUrl(firmId),
    });
    return formatJSONResponse(session, event);
  } catch (err) {
    console.log('error ->', err);
    return sendError(400, { error: err.message });
  }
};
