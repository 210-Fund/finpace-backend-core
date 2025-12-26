# Serverless - AWS Node.js Typescript

This project has been generated using the `aws-nodejs-typescript` template from the [Serverless framework](https://www.serverless.com/).

For detailed instructions, please refer to the [documentation](https://www.serverless.com/framework/docs/providers/aws/).

## Installation/deployment instructions

Depending on your preferred package manager, follow the instructions below to deploy your project.

> **Requirements**: NodeJS `lts/fermium (v.14.15.0)`. If you're using [nvm](https://github.com/nvm-sh/nvm), run `nvm use` to ensure you're using the same Node version in local and in your lambda's runtime.

### Using NPM

- Run `npm i` to install the project dependencies
- Run `npm run deploy:staging` to deploy this stack to AWS

### Using Yarn

- Run `yarn` to install the project dependencies
- Run `yarn sls deploy` to deploy this stack to AWS

## Test your service

This template contains a single lambda function triggered by an HTTP request made on the provisioned API Gateway REST API `/hello` route with `POST` method. The request body must be provided as `application/json`. The body structure is tested by API Gateway against `src/functions/hello/schema.ts` JSON-Schema definition: it must contain the `name` property.

- requesting any other path than `/hello` with any other method than `POST` will result in API Gateway returning a `403` HTTP error code
- sending a `POST` request to `/hello` with a payload **not** containing a string property named `name` will result in API Gateway returning a `400` HTTP error code
- sending a `POST` request to `/hello` with a payload containing a string property named `name` will result in API Gateway returning a `200` HTTP status code with a message saluting the provided name and the detailed event processed by the lambda

> :warning: As is, this template, once deployed, opens a **public** endpoint within your AWS account resources. Anybody with the URL can actively execute the API Gateway endpoint and the corresponding lambda. You should protect this endpoint with the authentication method of your choice.

### Locally

In order to test the hello function locally, run the following command:

- `npx sls invoke local -f hello --path src/functions/hello/mock.json` if you're using NPM
- `yarn sls invoke local -f hello --path src/functions/hello/mock.json` if you're using Yarn

Check the [sls invoke local command documentation](https://www.serverless.com/framework/docs/providers/aws/cli-reference/invoke-local/) for more information.

### Remotely

Copy and replace your `url` - found in Serverless `deploy` command output - and `name` parameter in the following `curl` command in your terminal or in Postman to test your newly deployed application.

```
curl --location --request POST 'https://myApiEndpoint/dev/hello' \
--header 'Content-Type: application/json' \
--data-raw '{
    "name": "Frederic"
}'
```

## Template features

### Project structure

The project code base is mainly located within the `src` folder. This folder is divided in:

- `functions` - containing code base and configuration for your lambda functions
- `libs` - containing shared code base between your lambdas

```
.
├── src
│   ├── functions               # Lambda configuration and source code folder
│   │   ├── hello
│   │   │   ├── handler.ts      # `Hello` lambda source code
│   │   │   ├── index.ts        # `Hello` lambda Serverless configuration
│   │   │   ├── mock.json       # `Hello` lambda input parameter, if any, for local invocation
│   │   │   └── schema.ts       # `Hello` lambda input event JSON-Schema
│   │   │
│   │   └── index.ts            # Import/export of all lambda configurations
│   │
│   └── libs                    # Lambda shared code
│       └── apiGateway.ts       # API Gateway specific helpers
│       └── handlerResolver.ts  # Sharable library for resolving lambda handlers
│       └── lambda.ts           # Lambda middleware
│
├── package.json
├── serverless.ts               # Serverless service file
├── tsconfig.json               # Typescript compiler configuration
├── tsconfig.paths.json         # Typescript paths
└── webpack.config.js           # Webpack configuration
```

### 3rd party libraries

- [@serverless/typescript](https://github.com/serverless/typescript) - provides up-to-date TypeScript definitions for your `serverless.ts` service file

### Advanced usage

Any tsconfig.json can be used, but if you do, set the environment variable `TS_NODE_CONFIG` for building the application, eg `TS_NODE_CONFIG=./tsconfig.app.json npx serverless webpack`

<!-- 1. check sourcemap support -->
<!-- 2. check jest support -->
<!-- 3. Include sockets -->
<!-- 4. Use aws amplify pubsub with Iot provider. -->
<!-- 5. what if a client subscribes to other firms? shall we use firms name in the topic? find out a way to securily subscribe/limit users to only what they can subscribe to. -->

7. Assign IoT policy to users on post confirm lambda

8. send message to all the firm admins?
   ${firmId}/templates
    ${firmId}/clients and ${firmId}/advisors or maybe ${firmId}/users
    ${firmId}/envelopes
   ${firmId}/integrations
   ${firmId}/notifications

   policy: {firmId}-firmAdmins

   {
   ${firmId}/\*
   }

9. send message to all the advisors?

   ${firmId}/advisors/templates
    ${firmId}/advisors/integrations
   ${firmId}/advisors/notifications

   policy: {firmId}-firmAdvisors

   {
   ${firmId}/advisors/\*
   }

10. send message to one advisor?
    ${firmId} prefix is not required I guess

    ${advisorId}/envelopes or ${cognito-sub}/envelopes
    ${advisorId}/clients or ${cognito-sub}/clients
    ${advisorId}/notifications or ${cognito-sub}/notifications

11. send message tp one client?
    ${clientId}/envelopes or ${cognito-sub}/envelopes
    ${clientId}/notifications or ${cognito-sub}/notifications

Policy 0: Individual iot core policy

    Policy: iot-core-policy
    {
        ${cognito-sub}/*
    }

Create the policy during bitsy provisioning dev setup

policy 1: when firm admin signs up

policy: {firmId}-firmAdmins

    {
        ${firmId}/*
    }

when the firmAdmin log in and send register call, attach the policy 1 and polic 0.

// in post confirmation lambda, generate a firmId, insert into db, create the policy1.

policy 2: {firmId}-firmAdvisors

    {
        ${firmId}/advisors/*
    }

// in post confirmation lambda, generate a firmId, insert into db, create the policy2. along with policy 1.

when the firmAdvisor log in and send register call, attach the policy 2 and policy 0.

When a client log in and send register call, attach policy 0.

so firm admins and advisors will have two policies attached, and clients will have just a single policy attached.

and each firm will have two custom policies during post confirmation lambda.

https://www.serverless.com/framework/docs/providers/aws/events/apigateway/#easiest-and-cicd-friendly-example-of-using-shared-api-gateway-and-api-resources

https://qx1vfhwc1e.execute-api.us-east-1.amazonaws.com/dev/*

approach 1 is to use same api gateway by referencing the api and resource id in the new service, if that doesn't work, will try to go with
multiple api gateways with custom domain name base path mapping

https://github.com/serverless/serverless/issues/4711

TODO:

1. write a scheduler which deletes preview (created) envelopes which are 15 days old
2. write a scheduler which deletes forms which are draft and 30 days old
