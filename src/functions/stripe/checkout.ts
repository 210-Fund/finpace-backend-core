import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { formatJSONResponse, getFrontendBaseUrl, sendError } from '../../../libs/apiGateway';
import Stripe from 'stripe';
import { getUserInfo } from '../../../libs/utils';
import { STRIPE_TOKEN, STAGE } from '../../../libs/config';

const planTypes = ['sell', 'prospect', 'protect'];
const paymentFrequencies = ['monthly', 'yearly'];

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const role = reqUser['custom:role'];

  if (role !== 'firm-admin') {
    return sendError(403, { error: 'Operation valid only for firm admins.' });
  }

  //Read attribues
  const { customerId, planType, paymentFreq, redirectParams, quantity = 1, successUrlPath } = JSON.parse(event.body!);

  //Check if received customerEmail or priceId else return error
  if (!customerId || !planType || !paymentFreq) {
    return sendError(400, { error: 'The function must be called with customerId, planType and paymentFreq' });
  }

  if (!planTypes.includes(planType)) {
    return sendError(400, { error: `Possible plan types: ${planTypes}` });
  }

  if (!paymentFrequencies.includes(paymentFreq)) {
    return sendError(400, { error: `Possible payment frequency: ${paymentFrequencies}` });
  }

  //Create redirectParams if received the redirectParams attribute
  let redirectParamsString = '';
  if (redirectParams && Object.keys(redirectParams) && Object.keys(redirectParams).length) {
    redirectParamsString = Object.keys(redirectParams)
      .map((key) => {
        return key + '=' + encodeURIComponent(redirectParams[key]);
      })
      .join('&');
  }
  if (redirectParamsString) {
    redirectParamsString = `&${redirectParamsString}`;
  }

  //Create instance of Stripe
  const stripe = new Stripe(STRIPE_TOKEN as string, {
    apiVersion: '2023-10-16',
  });

  const priceId = `${planType}__${paymentFreq}__${STAGE}`;

  //Error handler
  try {
    const successUrl = successUrlPath ? `${getFrontendBaseUrl(firmId)}${successUrlPath}` : `${getFrontendBaseUrl(firmId)}`;
    //Create checkout session
    const session: any = await stripe.checkout.sessions.create({
      customer: customerId,
      payment_method_types: ['card'],
      line_items: [
        {
          price: priceId,
          quantity,
          adjustable_quantity: {
            enabled: true,
            minimum: 1,
            maximum: 999999,
          },
        },
      ],
      mode: 'subscription',
      success_url: `${successUrl}?planType=${planType}&checkout_success=1&session_id={CHECKOUT_SESSION_ID}${redirectParamsString}`,
      cancel_url: `${successUrl}?planType=${planType}&checkout_cancelled=1${redirectParamsString}`,
    });
    return formatJSONResponse(session, event);
  } catch (err) {
    return sendError(400, { error: err.message });
  }
};
