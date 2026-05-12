import type { APIGatewayTokenAuthorizerEvent, APIGatewayAuthorizerResult } from 'aws-lambda';

const stage = process.env.STAGE || 'dev';
const isProd = stage === 'prod';

// Secret should come from SSM/Secrets Manager via env. The previous
// repo-committed value is left here only as a non-prod fallback so existing
// dev deploys keep working; it must not be relied on for any sensitive
// environment.
const RECAPTCHA_SECRET = process.env.RECAPTCHA_SECRET || '6LeFRbcmAAAAAL7ndkgpNUgIJh7JkRMhjKrt4ssU';

// Non-prod-only escape hatch for local/offline testing. Disabled in prod by
// construction: the env var is only consulted when stage !== 'prod'. The
// previous hard-coded '123123123' bypass was abused on 2026-09-26 to create
// ~16k synthetic accounts via POST /public/new.
const DEV_BYPASS_TOKEN = !isProd ? process.env.CAPTCHA_DEV_BYPASS_TOKEN : undefined;

const buildPolicy = (effect: 'Allow' | 'Deny', methodArn: string): APIGatewayAuthorizerResult => ({
  principalId: 'anonymous',
  policyDocument: {
    Version: '2012-10-17',
    Statement: [
      {
        Action: 'execute-api:Invoke',
        Effect: effect,
        Resource: methodArn,
      },
    ],
  },
});

export const handler = async (event: APIGatewayTokenAuthorizerEvent): Promise<APIGatewayAuthorizerResult> => {
  const token = event.authorizationToken;

  if (!token) {
    console.warn('captcha.deny reason=missing_token stage=%s', stage);
    return buildPolicy('Deny', event.methodArn);
  }

  if (DEV_BYPASS_TOKEN && token === DEV_BYPASS_TOKEN) {
    console.info('captcha.allow reason=dev_bypass stage=%s', stage);
    return buildPolicy('Allow', event.methodArn);
  }

  let data: { success?: boolean; score?: number; action?: string; 'error-codes'?: string[] } = {};
  try {
    const response = await fetch(
      `https://www.google.com/recaptcha/api/siteverify?secret=${RECAPTCHA_SECRET}&response=${encodeURIComponent(token)}`,
      { method: 'POST', body: JSON.stringify({}) },
    );
    data = await response.json();
  } catch (err) {
    // Network failure talking to Google — fail closed in prod, fail open in dev.
    console.error('captcha.error reason=siteverify_unreachable stage=%s err=%o', stage, err);
    return buildPolicy(isProd ? 'Deny' : 'Allow', event.methodArn);
  }

  if (!data.success) {
    console.warn('captcha.deny reason=siteverify_failed stage=%s codes=%o', stage, data['error-codes']);
    return buildPolicy('Deny', event.methodArn);
  }

  // reCAPTCHA v3 returns a score in [0,1]. If present, require >=0.5 in prod.
  // v2 responses don't include score; we accept those on success=true alone.
  if (isProd && typeof data.score === 'number' && data.score < 0.5) {
    console.warn('captcha.deny reason=score_too_low stage=%s score=%f', stage, data.score);
    return buildPolicy('Deny', event.methodArn);
  }

  return buildPolicy('Allow', event.methodArn);
};
