import { EventBridgeEvent } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { upsertWealthboxClient } from '../wealthbox/contacts/upsert';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { ADVISOR_INTEGRATIONS_TABLE, ZAPIER_TABLE } from '../../../libs/config';

export const execute = async (event: EventBridgeEvent<string, any>): Promise<void> => {
  console.log('zapierTrigger event %o', event);
  const { firmId, advisorId, type, payload } = event.detail;

  // get advisor's wealthbox integration
  const [wealthboxIntegration, zapierWebhook] = await Promise.all([
    ddbDocClient
      .send(
        new GetCommand({
          TableName: ADVISOR_INTEGRATIONS_TABLE,
          Key: {
            advisorId,
            id: 'wealthbox',
          },
        }),
      )
      .then((res) => res.Item),
    ddbDocClient
      .send(
        new GetCommand({
          TableName: ZAPIER_TABLE,
          Key: { tenantIdadvisorId: `${firmId}::${advisorId}`, type },
        }),
      )
      .then((res) => res.Item),
  ]);

  if (zapierWebhook) {
    const { targetUrl } = zapierWebhook;

    // Call the zapier webhook
    await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }).catch((err) => {
      console.error('Error calling zapier webhook', err);
    });
    console.log('Called zapier webhook for %s::%s::%s', firmId, advisorId, type);
  } else {
    console.log('No zapier webhook found for %s::%s::%s', firmId, advisorId, type);
  }

  const validTriggersForWealthbox = ['new_client', 'update_client'];

  if (wealthboxIntegration && validTriggersForWealthbox.includes(type)) {
    console.log('Wealthbox integration found for %s::%s::%s', firmId, advisorId, type);

    await upsertWealthboxClient({
      integration: wealthboxIntegration,
      payload,
      firmId,
      advisorId,
    });
    console.log('Called wealthbox upsert for %s::%s', firmId, advisorId);
  } else {
    console.log('No wealthbox integration found for %s::%s', firmId, advisorId);
  }
};
