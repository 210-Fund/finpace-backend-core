import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { UpdateCommand, type UpdateCommandInput } from '@aws-sdk/lib-dynamodb';
import { AttachPolicyCommand, IoTClient } from '@aws-sdk/client-iot';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { updateItem } from '../../libs/updateDynamoDBItem';
import { getUserInfo } from '../../../libs/utils';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { ADVISORS_TABLE, AWS_REGION, STAGE } from '../../../libs/config';

const iot = new IoTClient({
  region: AWS_REGION,
  endpoint: `https://iot.${AWS_REGION}.amazonaws.com`,
});

const stage = STAGE;

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  console.log('event %o', event);
  console.log('context %o', context);

  const reqUser = await getUserInfo(event);

  console.log('user from cognito %o', reqUser);

  const firmId = reqUser['custom:firmId'];
  const role = reqUser['custom:role'];
  const sub = reqUser['sub'];

  if (role === 'super-admin') {
    console.error('super-admin should not be able to register a user.');
    return formatJSONResponse({ noop: true }, event);
  }

  const { cognitoIdentityId } = JSON.parse(event.body as string);

  if (!cognitoIdentityId) {
    console.error('missing cognitoIdentityId in the payload.');
    return sendError(400, { error: 'missing cognitoIdentityId in the payload.' });
  }

  const promises: Promise<unknown>[] = [];
  promises.push(
    iot
      .send(new AttachPolicyCommand({ policyName: `${stage}-general`, target: cognitoIdentityId }))
      .then(() => {
        console.log('General policy attached');
      })
      .catch((err) => {
        if (err.name === 'ResourceAlreadyExistsException') {
          console.info('User already had the general policy attached.');
        } else {
          console.error('Error while attaching general policy to the user', err);
        }
      }),
  );

  const params: UpdateCommandInput = {
    TableName: '',
    Key: {
      firmId,
      id: sub,
    },
    UpdateExpression: 'set #ck = :cv',
    ExpressionAttributeNames: {
      '#ck': 'cognitoIdentityId',
    },
    ExpressionAttributeValues: {
      ':cv': cognitoIdentityId,
    },
    ReturnValues: 'ALL_NEW',
  };

  if (role === 'firm-admin') {
    promises.push(
      iot
        .send(new AttachPolicyCommand({ policyName: `${stage}-${firmId}-firmAdmins`, target: cognitoIdentityId }))
        .then(() => {
          console.log('Firm admin policy attached');
        })
        .catch((err) => {
          if (err.name === 'ResourceAlreadyExistsException') {
            console.info('User already had the firm admin policy attached.');
          } else {
            console.error('Error while attaching firm admin policy to the user', err);
          }
        }),
    );

    params.TableName = `${stage}-firm-admins`;
  } else if (role === 'advisor') {
    promises.push(
      iot
        .send(new AttachPolicyCommand({ policyName: `${stage}-${firmId}-firmAdvisors`, target: cognitoIdentityId }))
        .then(() => {
          console.log('Advisors policy attached');
        })
        .catch((err) => {
          if (err.name === 'ResourceAlreadyExistsException') {
            console.info('User already had the advisor policy attached.');
          } else {
            console.error('Error while attaching advisor policy to the user', err);
          }
        }),
    );

    params.TableName = `${stage}-advisors`;
  } else if (role === 'client') {
    params.TableName = `${stage}-clients`;
  }

  if (!params.TableName) {
    console.error('Invalid role, cannot register user.');
    return sendError(400, { error: 'Invalid role, cannot register user.' });
  }

  const newUser = await ddbDocClient.send(new UpdateCommand(params)).then((i) => {
    console.log('updated cognitoIdentityId for the user');
    return i.Attributes;
  });

  if (role === 'firm-admin' && newUser?.isAdvisor) {
    console.log('registering user is a firm admin who is also an advisor, so updating advisor table as well.');
    promises.push(updateItem(ADVISORS_TABLE as string, { firmId, id: sub }, [], { cognitoIdentityId }, true));
  }

  await Promise.allSettled(promises);

  // TODO: allow ui to update custom:cognitoIdentityId before register call that way custom:cognitoIdentityId will be available in the rest of the calls.
  // or we can also call https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminUpdateUserAttributes.html from register call

  return formatJSONResponse(
    {
      subscription: firmId,
    },
    event,
  );
};

// Algo:
// When a firm signs up, we create iot policies: firmname/*, firmname/advisorname/*
// Attach the firmname/* policy to the cognito user identity.
// When advisor signs up, attach firmname/advisorname/* to the advisor.
// An advisor can only listen to firmname/advisorname/* topics.
// A firm can only listen to firmname topics.
// Only lambda can publish to topics, iot policies created during step one should not have publish statement.
// After making a database call, a lambda can publish a message to both firm and firm/advisor topics with the record created or modified,
// and then UI can either deicide to update the values inline or make another API call to backend to get the complete dataset.
