"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const strict_1 = __importDefault(require("node:assert/strict"));
const compliance_1 = require("./compliance");
(0, node_test_1.describe)('legal compliance contracts', () => {
    (0, node_test_1.it)('exposes the current legal policy version string', () => {
        strict_1.default.match(compliance_1.LEGAL_POLICY_VERSION, /^\d{4}-\d{2}-\d{2}$/);
    });
    (0, node_test_1.it)('requires explicit Terms and age/guardian attestation on signup', () => {
        strict_1.default.equal(compliance_1.SignupConsentSchema.safeParse({ acceptTerms: true, confirmAgeOrGuardian: true }).success, true);
        strict_1.default.equal(compliance_1.SignupConsentSchema.safeParse({ acceptTerms: false, confirmAgeOrGuardian: true }).success, false);
        strict_1.default.equal(compliance_1.SignupConsentSchema.safeParse({ acceptTerms: true, confirmAgeOrGuardian: false }).success, false);
    });
    (0, node_test_1.it)('requires exact DELETE confirmation string for account erasure', () => {
        strict_1.default.equal(compliance_1.DeleteAccountSchema.safeParse({ confirmation: 'DELETE' }).success, true);
        strict_1.default.equal(compliance_1.DeleteAccountSchema.safeParse({ confirmation: 'delete' }).success, false);
        strict_1.default.equal(compliance_1.DeleteAccountSchema.safeParse({ confirmation: '' }).success, false);
    });
    (0, node_test_1.it)('validates copyright and leaked-exam takedown payloads strictly', () => {
        const valid = compliance_1.TakedownRequestSchema.safeParse({
            reporterName: 'Dr. Kwame Mensah',
            reporterEmail: 'k.mensah@upsa.edu.gh',
            reporterRole: 'Lecturer / Rights Holder',
            targetUrlOrTitle: 'DCIT 301 Lecture Slides Week 4',
            courseCode: 'DCIT 301',
            reason: 'copyright',
            details: 'These slides contain restricted departmental course material not cleared for external redistribution.',
            goodFaithConfirmed: true,
        });
        strict_1.default.equal(valid.success, true);
        const missingGoodFaith = compliance_1.TakedownRequestSchema.safeParse({
            reporterName: 'Student',
            reporterEmail: 'bad-email',
            reporterRole: 'Student',
            targetUrlOrTitle: 'Exam',
            reason: 'confidential_exam',
            details: 'short',
            goodFaithConfirmed: false,
        });
        strict_1.default.equal(missingGoodFaith.success, false);
    });
    (0, node_test_1.it)('identifies UniStudy localStorage keys while sparing unrelated host keys', () => {
        strict_1.default.equal((0, compliance_1.isLocalStudyStorageKey)('slideNote_123'), true);
        strict_1.default.equal((0, compliance_1.isLocalStudyStorageKey)('slideChat_abc'), true);
        strict_1.default.equal((0, compliance_1.isLocalStudyStorageKey)('offline_exp_99'), true);
        strict_1.default.equal((0, compliance_1.isLocalStudyStorageKey)('unistudy_ws_v1:user:math_solver'), true);
        strict_1.default.equal((0, compliance_1.isLocalStudyStorageKey)('unistudy_last_uid'), true);
        strict_1.default.equal((0, compliance_1.isLocalStudyStorageKey)('dismissed_announcement_4'), true);
        strict_1.default.equal((0, compliance_1.isLocalStudyStorageKey)('sb-xyz-auth-token'), true);
        strict_1.default.equal((0, compliance_1.isLocalStudyStorageKey)('unrelated_third_party_key'), false);
    });
});
