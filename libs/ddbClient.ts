import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { AWS_REGION } from './config';

// Create an Amazon DynamoDB service client object.
const ddbClient = new DynamoDBClient({ region: AWS_REGION });
export { ddbClient };
