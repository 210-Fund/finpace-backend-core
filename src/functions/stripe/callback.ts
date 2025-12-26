import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import Stripe from 'stripe';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { queryItems } from '../../libs/queryDynamoDBItems';

import { FIRMS_TABLE, STRIPE_WEBHOOKS, STRIPE_EVENT_SIGNING, STAGE } from '../../../libs/config';

const stage = STAGE;

const stripeEvents = new Stripe(STRIPE_WEBHOOKS as string, {
  apiVersion: '2023-10-16',
});

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  console.log('stripe event', event);

  const sig = event.headers['Stripe-Signature'] as string;

  try {
    const stripeEvent = stripeEvents.webhooks.constructEvent(event.body as string, sig, STRIPE_EVENT_SIGNING as string);

    console.log('stripe event %o', stripeEvent);

    const eventType = stripeEvent.type;
    const { customer, customer_email, lines, plan } = stripeEvent.data.object as any;
    console.log(customer_email, customer);

    const oneTimeData = lines?.data.find((l) => l.price.type === 'one_time');
    const subscriptionData = lines?.data.find((l) => l.price.type === 'recurring' && l.amount > 0);
    const priceId = subscriptionData?.price.id || '';

    const splittedPrice = eventType === 'customer.subscription.deleted' ? plan.id?.split('__') : priceId.split('__');
    if (splittedPrice[splittedPrice.length - 1] !== stage) {
      return formatJSONResponse({ stage }, event);
    }

    if (oneTimeData) {
      console.log('One time data found in the payment info', oneTimeData);
    }

    const firms = await queryItems({
      tableName: FIRMS_TABLE as string,
      keyCondition: { stripeCustomerId: customer },
      indexName: 'stripeCustomerId-index',
    });
    const firm: any = firms[0];

    if (firm) {
      console.log('Firm being processed: %o', firm);
    } else {
      return formatJSONResponse({ status: 'firm not found' }, event);
    }

    let addOnForms = true;
    const planId = splittedPrice[0];
    if (planId === 'prospect' && !oneTimeData && !firm.plan?.addOnForms) {
      addOnForms = false;
    }

    // for invoices paid on recurring basis, Stripe might fire invoice.paid event
    // or might fire both invoice.payment_succeeded and invoice.paid
    // https://stripe.com/docs/billing/subscriptions/webhooks
    // https://stripe.com/docs/customer-management/integrate-customer-portal
    if (eventType === 'invoice.payment_succeeded') {
      // Add 5-day buffer to eventCurrentPeriodEnd
      const dayMilliSeconds = 5 * 60 * 60 * 24 * 1000;
      const subscriptionEnd = subscriptionData?.period?.end || 0;
      const bufferedCurrentPeriodEnd = new Date(subscriptionEnd * 1000 + dayMilliSeconds).toISOString();

      await updateItem(
        FIRMS_TABLE as string,
        { id: firm.id },
        [],
        {
          plan: {
            priceId,
            planId,
            advisorLimit: subscriptionData?.quantity || 1,
            currentPeriodEnd: bufferedCurrentPeriodEnd,
            freeTrial: false,
            addOnForms,
          },
        },
        true,
        {
          statement: 'attribute_exists(stripeCustomerId)',
        },
      );
    } else if (eventType === 'invoice.payment_failed') {
      await updateItem(
        FIRMS_TABLE as string,
        { id: firm.id },
        [],
        {
          plan: {
            priceId: '',
            planId: '',
            advisorLimit: 0,
            freeTrial: false,
            currentPeriodEnd: new Date().toISOString(),
            addOnForms,
          },
        },
        true,
        {
          statement: 'attribute_exists(stripeCustomerId)',
        },
      );
    } else if (eventType === 'customer.subscription.updated') {
      // TODO: for now we are invoicing immediately, so this event is capture there
    } else if (eventType === 'customer.subscription.deleted') {
      await updateItem(
        FIRMS_TABLE as string,
        { id: firm.id },
        [],
        {
          plan: {
            priceId: '',
            planId: '',
            advisorLimit: 0,
            freeTrial: false,
            currentPeriodEnd: new Date().toISOString(),
            addOnForms,
          },
        },
        true,
        {
          statement: 'attribute_exists(stripeCustomerId)',
        },
      );
    }

    return formatJSONResponse({ ok: 'ok' }, event);
  } catch (err) {
    console.error('error from Stripe', err);
    return sendError(500, { error: err.message }); // Signing signature failure, return an error 400
  }
};
