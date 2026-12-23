import { GoogleGenerativeAI } from '@google/generative-ai';

/**
 * All configured Gemini keys, primary first. Backup keys (e.g. a second
 * project) are tried when the primary fails, so one expired key never
 * disables AI features. Values are never logged.
 */
export function getGeminiApiKeys(): string[] {
  const keys = [
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEY_BACKUP,
    process.env.GEMINI_API_KEY_2,
  ]
    .map((k) => (k || '').trim())
    .filter(Boolean);
  return Array.from(new Set(keys));
}

/**
 * Runs `fn` against each configured Gemini client until one returns a
 * non-null result. Returns null when every key fails.
 */
export async function withGeminiFallback<T>(
  fn: (genAI: GoogleGenerativeAI, keyIndex: number) => Promise<T | null | undefined>
): Promise<T | null> {
  for (const [index, key] of getGeminiApiKeys().entries()) {
    try {
      const result = await fn(new GoogleGenerativeAI(key), index);
      if (result !== null && result !== undefined) return result;
    } catch {
      // Try the next key.
    }
  }
  return null;
}
