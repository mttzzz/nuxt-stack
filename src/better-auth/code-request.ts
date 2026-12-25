export const SEND_CODE_PATH = '/email-otp/send-verification-otp'

/** The address a sign-in code is requested for. Other requests give `undefined`: an email goes out only with a sign-in code. */
export function codeRequestAddress({ path, body }: { path?: string; body?: unknown }): string | undefined {
  if (path !== SEND_CODE_PATH || typeof body !== 'object' || body === null) return undefined
  if (Reflect.get(body, 'type') !== 'sign-in') return undefined
  const email: unknown = Reflect.get(body, 'email')
  return typeof email === 'string' && email !== '' ? email.trim().toLowerCase() : undefined
}
