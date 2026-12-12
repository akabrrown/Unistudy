import { z } from 'zod';

/**
 * Current effective version of UniStudy's Terms of Service & Privacy Policy.
 * Persisted alongside user signup/onboarding consent timestamps for auditability.
 */
export const LEGAL_POLICY_VERSION = '2026-12-07';

export const SignupConsentSchema = z.object({
  acceptTerms: z.literal(true, {
    message: 'You must accept the Terms of Service and Privacy Policy to create an account.',
  }),
  confirmAgeOrGuardian: z.literal(true, {
    message:
      'You must confirm you are at least 18 years old or have parent/guardian permission to use UniStudy AI.',
  }),
});

export const DeleteAccountSchema = z.object({
  confirmation: z.literal('DELETE', {
    message: 'Type DELETE in capital letters to permanently erase your account.',
  }),
});

export const TakedownReasonEnum = z.enum([
  'copyright',
  'confidential_exam',
  'privacy',
  'other',
]);

export const TakedownRequestSchema = z.object({
  reporterName: z
    .string()
    .trim()
    .min(2, 'Please provide your full name or institutional title.')
    .max(120, 'Name cannot exceed 120 characters.'),
  reporterEmail: z
    .string()
    .trim()
    .email('Please enter a valid contact email address.')
    .max(255),
  reporterRole: z
    .string()
    .trim()
    .min(2, 'Please state your role (e.g., Lecturer, Rights Holder, University Officer, Student).')
    .max(120),
  targetUrlOrTitle: z
    .string()
    .trim()
    .min(3, 'Please specify the document title, URL, or resource ID.')
    .max(500),
  courseCode: z
    .string()
    .trim()
    .max(40)
    .optional()
    .or(z.literal('')),
  reason: TakedownReasonEnum,
  details: z
    .string()
    .trim()
    .min(15, 'Please provide at least 15 characters explaining your takedown request.')
    .max(4000, 'Details cannot exceed 4,000 characters.'),
  goodFaithConfirmed: z.literal(true, {
    message: 'You must confirm your good-faith belief before submitting a takedown notice.',
  }),
});

export type TakedownRequestInput = z.infer<typeof TakedownRequestSchema>;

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
export function isLocalStudyStorageKey(key: string): boolean {
  if (!key) return false;
  return LOCAL_STUDY_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}
