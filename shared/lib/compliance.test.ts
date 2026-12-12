import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGAL_POLICY_VERSION,
  SignupConsentSchema,
  DeleteAccountSchema,
  TakedownRequestSchema,
  isLocalStudyStorageKey,
} from './compliance';

describe('legal compliance contracts', () => {
  it('exposes the current legal policy version string', () => {
    assert.match(LEGAL_POLICY_VERSION, /^\d{4}-\d{2}-\d{2}$/);
  });

  it('requires explicit Terms and age/guardian attestation on signup', () => {
    assert.equal(
      SignupConsentSchema.safeParse({ acceptTerms: true, confirmAgeOrGuardian: true }).success,
      true
    );
    assert.equal(
      SignupConsentSchema.safeParse({ acceptTerms: false, confirmAgeOrGuardian: true }).success,
      false
    );
    assert.equal(
      SignupConsentSchema.safeParse({ acceptTerms: true, confirmAgeOrGuardian: false }).success,
      false
    );
  });

  it('requires exact DELETE confirmation string for account erasure', () => {
    assert.equal(DeleteAccountSchema.safeParse({ confirmation: 'DELETE' }).success, true);
    assert.equal(DeleteAccountSchema.safeParse({ confirmation: 'delete' }).success, false);
    assert.equal(DeleteAccountSchema.safeParse({ confirmation: '' }).success, false);
  });

  it('validates copyright and leaked-exam takedown payloads strictly', () => {
    const valid = TakedownRequestSchema.safeParse({
      reporterName: 'Dr. Kwame Mensah',
      reporterEmail: 'k.mensah@upsa.edu.gh',
      reporterRole: 'Lecturer / Rights Holder',
      targetUrlOrTitle: 'DCIT 301 Lecture Slides Week 4',
      courseCode: 'DCIT 301',
      reason: 'copyright',
      details: 'These slides contain restricted departmental course material not cleared for external redistribution.',
      goodFaithConfirmed: true,
    });
    assert.equal(valid.success, true);

    const missingGoodFaith = TakedownRequestSchema.safeParse({
      reporterName: 'Student',
      reporterEmail: 'bad-email',
      reporterRole: 'Student',
      targetUrlOrTitle: 'Exam',
      reason: 'confidential_exam',
      details: 'short',
      goodFaithConfirmed: false,
    });
    assert.equal(missingGoodFaith.success, false);
  });

  it('identifies UniStudy localStorage keys while sparing unrelated host keys', () => {
    assert.equal(isLocalStudyStorageKey('slideNote_123'), true);
    assert.equal(isLocalStudyStorageKey('slideChat_abc'), true);
    assert.equal(isLocalStudyStorageKey('offline_exp_99'), true);
    assert.equal(isLocalStudyStorageKey('unistudy_ws_v1:user:math_solver'), true);
    assert.equal(isLocalStudyStorageKey('unistudy_last_uid'), true);
    assert.equal(isLocalStudyStorageKey('dismissed_announcement_4'), true);
    assert.equal(isLocalStudyStorageKey('sb-xyz-auth-token'), true);
    assert.equal(isLocalStudyStorageKey('unrelated_third_party_key'), false);
  });
});
