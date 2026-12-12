"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TakedownRequestSchema = exports.TakedownReasonEnum = exports.DeleteAccountSchema = exports.SignupConsentSchema = exports.LEGAL_POLICY_VERSION = void 0;
exports.isLocalStudyStorageKey = isLocalStudyStorageKey;
const zod_1 = require("zod");
/**
 * Current effective version of UniStudy's Terms of Service & Privacy Policy.
 * Persisted alongside user signup/onboarding consent timestamps for auditability.
 */
exports.LEGAL_POLICY_VERSION = '2026-12-07';
exports.SignupConsentSchema = zod_1.z.object({
    acceptTerms: zod_1.z.literal(true, {
        message: 'You must accept the Terms of Service and Privacy Policy to create an account.',
    }),
    confirmAgeOrGuardian: zod_1.z.literal(true, {
        message: 'You must confirm you are at least 18 years old or have parent/guardian permission to use UniStudy AI.',
    }),
});
exports.DeleteAccountSchema = zod_1.z.object({
    confirmation: zod_1.z.literal('DELETE', {
        message: 'Type DELETE in capital letters to permanently erase your account.',
    }),
});
exports.TakedownReasonEnum = zod_1.z.enum([
    'copyright',
    'confidential_exam',
    'privacy',
    'other',
]);
exports.TakedownRequestSchema = zod_1.z.object({
    reporterName: zod_1.z
        .string()
        .trim()
        .min(2, 'Please provide your full name or institutional title.')
        .max(120, 'Name cannot exceed 120 characters.'),
    reporterEmail: zod_1.z
        .string()
        .trim()
        .email('Please enter a valid contact email address.')
        .max(255),
    reporterRole: zod_1.z
        .string()
        .trim()
        .min(2, 'Please state your role (e.g., Lecturer, Rights Holder, University Officer, Student).')
        .max(120),
    targetUrlOrTitle: zod_1.z
        .string()
        .trim()
        .min(3, 'Please specify the document title, URL, or resource ID.')
        .max(500),
    courseCode: zod_1.z
        .string()
        .trim()
        .max(40)
        .optional()
        .or(zod_1.z.literal('')),
    reason: exports.TakedownReasonEnum,
    details: zod_1.z
        .string()
        .trim()
        .min(15, 'Please provide at least 15 characters explaining your takedown request.')
        .max(4000, 'Details cannot exceed 4,000 characters.'),
    goodFaithConfirmed: zod_1.z.literal(true, {
        message: 'You must confirm your good-faith belief before submitting a takedown notice.',
    }),
});
const LOCAL_STUDY_KEY_PREFIXES = [
    'slideNote_',
    'slideChat_',
    'offline_exp_',
    'unistudy_',
    'dismissed_announcement_',
    'sb-',
];
/**
 * Returns true if a browser localStorage key belongs to UniStudy session or study caches.
 * Used during sign-out cleanup and 1-click shared-device purge.
 */
function isLocalStudyStorageKey(key) {
    if (!key)
        return false;
    return LOCAL_STUDY_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}
