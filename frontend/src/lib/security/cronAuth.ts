import crypto from 'crypto'

/**
 * Constant-time verification of the scheduler bearer token used by cron routes.
 * Fails closed when CRON_SECRET is not configured, and never compares secrets
 * with `===` (which leaks length/prefix timing information).
 */
export function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false

  const header = request.headers.get('authorization') || ''
  const expected = `Bearer ${secret}`

  const provided = Buffer.from(header, 'utf8')
  const wanted = Buffer.from(expected, 'utf8')

  if (provided.length !== wanted.length) return false
  return crypto.timingSafeEqual(provided, wanted)
}
