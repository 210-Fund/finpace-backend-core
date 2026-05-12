# IAC signing incident — May 2026

## What happened

Advisor JoAnn Mugavero sent an IAC envelope to client Chris Ann Binkley (Wealth Quarterback, template "IAC - Wealth Quarterback v7.2026"). The advisor saw a generic "something wrong" toast in the dashboard, but the client received the DocuSign email anyway. When the client opened the signing link, DocuSign's embedded UI rendered "failed to load". Cancelling the envelope and recreating reproduced the same advisor-side message.

## Backend contributing factors addressed in this PR

1. **`POST /envelopes/{id}/finalize`** ran `await updateEnvelope(...)` (DocuSign side effect that triggers recipient emails) before flipping the envelope status to `sent` in DynamoDB, and bundled the status flip with `postEnvelopeProcessingEvent` and `logActivity` in a single `Promise.all`. If any sibling rejected, the advisor saw a 500 even though DocuSign had already emailed the recipient. **Fix:** sequence the DB flip after the DocuSign update; run the fanout (Docubuild email, activity log, post-envelope event) via `Promise.allSettled` after the durable flip; log per-step failures with envelope/firm/advisor context.

2. **`GET /envelopes/{id}/documents/{docId}`** generated a presigned GET URL in the same `Promise.all` as the S3 PutObject of the rendered PDF. If the put failed, the caller still received a URL pointing at an object that did not exist. **Fix:** sequence put-then-presign so callers never see a URL whose object isn't durable.

3. **`GET /envelopes/{id}/recipients/{roleName}/url`** would call DocuSign `getRecipientView` against envelopes in terminal states (`cancelled`/`voided`/`declined`/`expired`), letting DocuSign render its own "failed to load" inside the embedded iframe. **Fix:** short-circuit terminal-state envelopes with a 410 + `errorCode: ENVELOPE_NOT_LOADABLE` before DocuSign is contacted.

4. **Error mapping.** Each of `finalize-envelope`, `get-signing-url`, `download-document`, `resend-signing-email`, and `update-envelope` previously returned a generic 500 `{ error: '...' }`. The frontend interceptor in `bitsy-advisor-v2/src/utils/axios.ts` falls back to a literal `'Something went wrong'` whenever `error.response.data` is missing. **Fix:** added `src/functions/docusign/errors.ts` with a `mapDocusignError(err)` helper that converts known DocuSign error codes (`RECIPIENT_NOT_IN_SEQUENCE`, `ENVELOPE_INVALID_STATUS`, `ENVELOPE_IS_VOIDED`, …) to actionable messages + `errorCode` strings the frontend can switch on.

5. **Structured logging.** All five handlers now emit a per-handler log context (`fn`, `firmId`, `advisorId`, `envelopeId`, `roleName`/`documentId` where relevant) and a one-line warn/error per failure branch. No PII or secrets are logged.

6. **SendGrid API key.** The literal key in `libs/config.ts:17` was committed to source control. This PR replaces it with `process.env.SENDGRID_API_KEY` and adds a defensive warn when the env var is unset. **The previously committed key must be rotated in the SendGrid dashboard before this change is deployed**, because it is recoverable from git history. Rotation is out of scope for this PR.

## Out of scope / follow-ups

- The DocuSign call in `finalize-envelope.ts` cannot be cleanly undone if the subsequent DB status flip fails. A future PR should evaluate whether to (a) check `getEnvelope` post-update to verify DocuSign-side state, or (b) wrap the entire transition in a Step Functions state machine with compensation. This PR mitigates the symptom (advisor sees a clear 500 with `errorCode: ENVELOPE_STATUS_FLIP_FAILED`) but does not eliminate the underlying non-atomicity.
- The hardcoded SendGrid key removal here is mechanical; the actual rotation requires a SendGrid admin and an infra change to inject the env var into the relevant Lambda functions. See `services/*/serverless.yml` for the per-service environment section.

## Manual reproduction with `f+perplextest@finpace.com`

The test account exists only in dev. To reproduce against dev (do NOT run this against prod):

1. Log in to `https://dev.finpace.app` as `f+perplextest@finpace.com`.
2. Create a test client whose email you control.
3. Open an IAC template (any template will do; the IAC v7.2026 template is firm-specific to Wealth Quarterback).
4. Open browser DevTools → Network with "Preserve log" on.
5. Click Send. Watch for:
   - `POST {bitsybackendv2}/envelopes/{id}/finalize` returning 2xx, then
   - `GET  {bitsybackendv2}/envelopes/{id}/recipients/{role}/url` returning 2xx.
6. Open the email link as the test client in an incognito window. The DocuSign signing page should load.
7. Cancel the envelope from the advisor view (`PUT /envelopes/{id}` with `{ status: 'cancelled', voidReason: '...' }`). Click the original DocuSign link again from the incognito window. With this PR's changes, the backend will not be re-contacted (DocuSign serves the link), but if the advisor app tries to mint a new in-app signing URL, the response is now `410` `errorCode: ENVELOPE_NOT_LOADABLE` instead of a generic 500.
8. Force-fail the post-finalize fanout (e.g. by temporarily revoking EventBridge `PutEvents` permission on the dev Lambda role) and verify that `POST /finalize` still returns 200 and that the per-step `console.error` entries appear in CloudWatch.

## Verification of structured error codes from the frontend

After this PR is deployed, the advisor app should switch on `error.response.data.errorCode` instead of (or in addition to) `error.response.data.error`. The error codes introduced here are:

- `ENVELOPE_NOT_FOUND`
- `ENVELOPE_ALREADY_FINALIZED`
- `ENVELOPE_NOT_LOADABLE`
- `FIRM_DOCUSIGN_INTEGRATION_MISSING`
- `RECIPIENT_NOT_FOUND`
- `RECIPIENT_IS_CC`
- `RECIPIENT_NOT_IN_SEQUENCE`
- `ENVELOPE_INVALID_STATUS`
- `ENVELOPE_CANNOT_VOID_INVALID_STATE`
- `ENVELOPE_DOES_NOT_EXIST`
- `ENVELOPE_IS_VOIDED`
- `USER_LACKS_PERMISSIONS`
- `ENVELOPE_STATUS_FLIP_FAILED`
- `FINALIZE_FAILED`
- `SIGNING_URL_FAILED`
- `DOCUMENT_DOWNLOAD_FAILED`
- `RESEND_FAILED`
- `UPDATE_ENVELOPE_FAILED`
