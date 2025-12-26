import type { APIGatewayProxyEventPathParameters, APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { getUserInfo } from '../../libs/utils';
import { sendNotification } from '../../../../libs/pub';
import { formatJSONResponse, sendError } from '../../../../libs/apiGateway';

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const { advisorId } = event.pathParameters as APIGatewayProxyEventPathParameters;

  try {
    await sendNotification({
      notificationType: 'export-advisor-activity-logs',
      payload: {
        firmId: reqUser['custom:firmId'],
        advisorId,
        submittedBy: {
          id: reqUser.sub,
          name: reqUser.name,
          email: reqUser.email,
        },
      } as any,
      sourceFunction: context.functionName,
    });

    return formatJSONResponse(
      {
        firmId: reqUser['custom:firmId'],
        advisorId,
        submittedBy: {
          id: reqUser.sub,
          name: reqUser.name,
          email: reqUser.email,
        },
        message: 'Request to export advisor activity logs successfully sent. You will receive an email with the download link shortly.',
      } as any,
      event,
    );
  } catch (e) {
    console.error('Error while updating event', e);
    return sendError(500, { error: `Error while updating event: ${e.message}` });
  }
};
