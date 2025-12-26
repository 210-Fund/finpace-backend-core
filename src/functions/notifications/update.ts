import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../../libs/utils';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { NOTIFICATIONS_TABLE } from '../../../libs/config';

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const { read, notificationIds } = JSON.parse(event.body as string);
  const sub = reqUser['sub'];
  const allowedAttributes = ['read'];

  console.log(sub);

  try {
    const notificationsUpdated: any[] = [];
    const notificationsFailed: string[] = [];
    await Promise.allSettled(
      notificationIds?.map((notificationId) => {
        const itemKey = { sub, id: notificationId };
        return updateItem(NOTIFICATIONS_TABLE, itemKey, allowedAttributes, { read }, false, {
          statement: 'attribute_exists(id)',
        })
          .then((notification) => {
            notificationsUpdated.push(notification);
          })
          .catch((e) => {
            if (e.name === 'ConditionalCheckFailedException') {
              // notification does not exists
              console.info(`Notification: ${notificationId} does not exists`);
            } else {
              console.error('Unable to update notification', e);
              notificationsFailed.push(notificationId);
            }
          });
      }),
    );

    // Try again notification have failed
    if (notificationsFailed.length) {
      console.debug(`unable to update ${notificationsFailed.length} notifications, retrying...`);
      await Promise.allSettled(
        notificationsFailed.map((notificationId) => {
          const itemKey = { sub, id: notificationId };
          return updateItem(NOTIFICATIONS_TABLE, itemKey, allowedAttributes, { read }, false, {
            statement: 'attribute_exists(id)',
          })
            .then((notification) => {
              notificationsUpdated.push(notification);
            })
            .catch((e) => {
              console.error('Unable to update notification in retry', e);
            });
        }),
      );
    }

    return formatJSONResponse(notificationsUpdated, event);
  } catch (e) {
    console.error('error while updating notification', e);
    return sendError(500, { error: `Unable to update notification: ${e.message}` });
  }
};
