// Guards for unauthenticated public endpoints (POST /public/new and friends).
//
// Added 2026-05-12 after the 2026-09-26 incident in which the captcha
// authorizer's hard-coded bypass token allowed ~16k synthetic accounts to be
// created with name "Asd" and emails matching forrest\d+@tuten\d+\.com. The
// captcha hole is fixed in services/forms-svc/functions/authorizer/captcha.ts;
// these guards are defense in depth so a future authorizer regression cannot
// re-open the same attack shape.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Conservative RFC-5322-ish check. We intentionally do not try to be perfect;
// downstream Cognito will reject anything truly malformed. The goal here is
// to reject obvious garbage early without an AdminCreateUserCommand call.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Known fingerprint of the 2026-09-26 fake cohort. We block in production
// only — leaving room for dev fixtures that happen to share the shape.
const FAKE_COHORT_EMAIL_RE = /^forrest\d+@tuten\d+\.[a-z]+$/i;

export type AbuseRejection =
  | { ok: true }
  | { ok: false; status: number; reason: string; userMessage: string };

export type PublicCreateInput = {
  firmId?: unknown;
  advisorId?: unknown;
  templateId?: unknown;
  clientName?: unknown;
  clientEmail?: unknown;
};

const isString = (v: unknown): v is string => typeof v === 'string';

export const validatePublicCreate = (
  input: PublicCreateInput,
  opts: { stage?: string } = {},
): AbuseRejection => {
  const isProd = (opts.stage ?? process.env.STAGE ?? 'dev') === 'prod';

  const { firmId, advisorId, templateId, clientName, clientEmail } = input;

  if (!isString(clientName) || !clientName.trim()) {
    return reject(400, 'missing_clientName', 'clientName is required.');
  }
  if (!isString(clientEmail) || !clientEmail.trim()) {
    return reject(400, 'missing_clientEmail', 'clientEmail is required.');
  }
  if (!isString(firmId) || !firmId.trim()) {
    return reject(400, 'missing_firmId', 'firmId is required.');
  }
  if (!isString(advisorId) || !advisorId.trim()) {
    return reject(400, 'missing_advisorId', 'advisorId is required.');
  }
  if (!isString(templateId) || !templateId.trim()) {
    return reject(400, 'missing_templateId', 'templateId is required.');
  }

  const name = clientName.trim();
  const email = clientEmail.trim();

  if (!EMAIL_RE.test(email)) {
    return reject(400, 'invalid_email_format', 'clientEmail is not a valid email address.');
  }
  if (email.length > 254) {
    return reject(400, 'email_too_long', 'clientEmail is too long.');
  }
  if (name.length < 2 || name.length > 200) {
    return reject(400, 'invalid_name_length', 'clientName must be between 2 and 200 characters.');
  }

  if (!UUID_RE.test(firmId)) {
    return reject(400, 'invalid_firmId', 'firmId is invalid.');
  }
  if (!UUID_RE.test(advisorId)) {
    return reject(400, 'invalid_advisorId', 'advisorId is invalid.');
  }
  if (!UUID_RE.test(templateId)) {
    return reject(400, 'invalid_templateId', 'templateId is invalid.');
  }

  // Production-only fingerprint block for the known fake cohort.
  if (isProd && FAKE_COHORT_EMAIL_RE.test(email)) {
    return reject(403, 'abuse_fingerprint_email', 'Submission rejected.');
  }

  return { ok: true };
};

const reject = (status: number, reason: string, userMessage: string): AbuseRejection => ({
  ok: false,
  status,
  reason,
  userMessage,
});

export const __test__ = { UUID_RE, EMAIL_RE, FAKE_COHORT_EMAIL_RE };
