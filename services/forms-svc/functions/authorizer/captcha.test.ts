// Run with: node --test --import tsx services/forms-svc/functions/authorizer/captcha.test.ts
//
// These tests cover the parts of the captcha authorizer that DO NOT call
// Google's siteverify endpoint: the dev-bypass gating and the missing-token
// rejection. The full siteverify path is exercised in integration tests
// against the deployed authorizer in dev.
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import type { APIGatewayTokenAuthorizerEvent } from 'aws-lambda';

const ARN = 'arn:aws:execute-api:us-east-1:594949483904:abc/prod/POST/public/new';

const buildEvent = (token: string): APIGatewayTokenAuthorizerEvent => ({
  type: 'TOKEN',
  methodArn: ARN,
  authorizationToken: token,
});

const loadHandler = async () => {
  // Bust ESM cache so the module's top-level env reads (STAGE,
  // CAPTCHA_DEV_BYPASS_TOKEN) re-evaluate on each test.
  const url = new URL(`./captcha.ts?cachebust=${Math.random()}`, import.meta.url).href;
  return (await import(url)).handler;
};

describe('captcha authorizer — bypass gating', () => {
  const originalEnv = { ...process.env };

  after(() => {
    process.env = originalEnv;
  });

  it('denies a missing/empty token regardless of stage', async () => {
    process.env.STAGE = 'prod';
    const handler = await loadHandler();
    const res = await handler(buildEvent(''));
    assert.equal(res.policyDocument.Statement[0].Effect, 'Deny');
  });

  it('honors CAPTCHA_DEV_BYPASS_TOKEN in dev', async () => {
    process.env.STAGE = 'dev';
    process.env.CAPTCHA_DEV_BYPASS_TOKEN = 'dev-only-secret';
    const handler = await loadHandler();
    const res = await handler(buildEvent('dev-only-secret'));
    assert.equal(res.policyDocument.Statement[0].Effect, 'Allow');
  });

  it('IGNORES CAPTCHA_DEV_BYPASS_TOKEN in prod', async () => {
    process.env.STAGE = 'prod';
    process.env.CAPTCHA_DEV_BYPASS_TOKEN = 'dev-only-secret';
    // Force siteverify to fail closed by pointing fetch at a non-resolvable host.
    const realFetch = globalThis.fetch;
    (globalThis as { fetch: typeof fetch }).fetch = async () => {
      throw new Error('siteverify-unreachable');
    };
    try {
      const handler = await loadHandler();
      const res = await handler(buildEvent('dev-only-secret'));
      assert.equal(res.policyDocument.Statement[0].Effect, 'Deny');
    } finally {
      (globalThis as { fetch: typeof fetch }).fetch = realFetch;
    }
  });

  it('denies in prod when the legacy hard-coded "123123123" token is presented', async () => {
    process.env.STAGE = 'prod';
    delete process.env.CAPTCHA_DEV_BYPASS_TOKEN;
    const realFetch = globalThis.fetch;
    // Simulate Google returning success=false for a token Google has never seen.
    (globalThis as { fetch: typeof fetch }).fetch = async () =>
      new Response(JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }), {
        status: 200,
      });
    try {
      const handler = await loadHandler();
      const res = await handler(buildEvent('123123123'));
      assert.equal(res.policyDocument.Statement[0].Effect, 'Deny');
    } finally {
      (globalThis as { fetch: typeof fetch }).fetch = realFetch;
    }
  });
});
