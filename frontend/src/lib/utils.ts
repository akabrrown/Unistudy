import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { formatAcademicLevel as formatAcademicLevelCanonical } from "@/lib/constants/upsa"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatAcademicLevel(
  year: string | number | null | undefined,
  programmeName?: string | null
): string {
  return formatAcademicLevelCanonical(year, programmeName)
}

/**
 * Safely coerces an unknown API, Supabase, or gateway error (including objects
 * like `{ code, message }` or `{ error: { code, message } }`) into a display string
 * so raw objects are never passed directly as React children (React error #31).
 */
export function extractErrorMessage(
  err: unknown,
  fallback = 'An unexpected error occurred.'
): string {
  if (typeof err === 'string') {
    const trimmed = err.trim()
    return trimmed || fallback
  }
  if (err instanceof Error) {
    return err.message?.trim() || fallback
  }
  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return obj.message.trim()
    }
    if (obj.error !== undefined && obj.error !== err) {
      const nested = extractErrorMessage(obj.error, '')
      if (nested) return nested
    }
    if (typeof obj.details === 'string' && obj.details.trim()) {
      return obj.details.trim()
    }
    if (typeof obj.code === 'string' && obj.code.trim()) {
      return obj.code.trim()
    }
  }
  return fallback
}



