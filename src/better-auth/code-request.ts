/** Адрес, на который просят код входа. Прочие запросы — `undefined`: письмо уходит только с кодом входа. */
export function codeRequestAddress({ path, body }: { path?: string; body?: unknown }): string | undefined {
  if (path !== '/email-otp/send-verification-otp' || typeof body !== 'object' || body === null) return undefined
  if (Reflect.get(body, 'type') !== 'sign-in') return undefined
  const email: unknown = Reflect.get(body, 'email')
  return typeof email === 'string' && email !== '' ? email.trim().toLowerCase() : undefined
}
