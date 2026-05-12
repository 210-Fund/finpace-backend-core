// Run with: node --test --import tsx services/forms-svc/libs/abuse-guards.test.ts
// (tsx is dev-only; the assertions here use only built-in node:test + node:assert.)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validatePublicCreate } from './abuse-guards';

const VALID_UUID_A = '11111111-1111-4111-8111-111111111111';
const VALID_UUID_B = '22222222-2222-4222-8222-222222222222';
const VALID_UUID_C = '33333333-3333-4333-8333-333333333333';

const baseInput = {
  firmId: VALID_UUID_A,
  advisorId: VALID_UUID_B,
  templateId: VALID_UUID_C,
  clientName: 'Real Person',
  clientEmail: 'real.person@example.com',
};

describe('validatePublicCreate', () => {
  it('accepts a well-formed dev submission', () => {
    const r = validatePublicCreate(baseInput, { stage: 'dev' });
    assert.equal(r.ok, true);
  });

  it('accepts a well-formed prod submission', () => {
    const r = validatePublicCreate(baseInput, { stage: 'prod' });
    assert.equal(r.ok, true);
  });

  it('rejects missing required fields with 400', () => {
    const r = validatePublicCreate({ ...baseInput, clientEmail: '' });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 400);
      assert.equal(r.reason, 'missing_clientEmail');
    }
  });

  it('rejects non-UUID firmId before any AWS call', () => {
    const r = validatePublicCreate({ ...baseInput, firmId: 'not-a-uuid' });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, 'invalid_firmId');
  });

  it('rejects invalid email shape', () => {
    const r = validatePublicCreate({ ...baseInput, clientEmail: 'not-an-email' });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, 'invalid_email_format');
  });

  it('rejects oversized clientName', () => {
    const r = validatePublicCreate({ ...baseInput, clientName: 'x'.repeat(201) });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, 'invalid_name_length');
  });

  it('blocks the known 2026-09-26 fake cohort fingerprint in prod', () => {
    const r = validatePublicCreate(
      { ...baseInput, clientEmail: 'forrest20117@tuten20117.com', clientName: 'Asd' },
      { stage: 'prod' },
    );
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 403);
      assert.equal(r.reason, 'abuse_fingerprint_email');
    }
  });

  it('does NOT block the fake-cohort fingerprint in dev (fixtures may use it)', () => {
    const r = validatePublicCreate(
      { ...baseInput, clientEmail: 'forrest20117@tuten20117.com', clientName: 'Asd' },
      { stage: 'dev' },
    );
    assert.equal(r.ok, true);
  });

  it('rejects non-string inputs without throwing', () => {
    // Simulate a malformed JSON body that yields a number where a string is expected.
    const r = validatePublicCreate({ ...baseInput, firmId: 12345 as unknown as string });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, 'missing_firmId');
  });
});
