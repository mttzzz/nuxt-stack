/* CODE FOR AN UNKNOWN ADDRESS. With `disableSignUp` Better Auth sends it no email but responds with success:
   the form promises a code, and a person with a typo in the address looks for it in "Spam". */

import { isFields } from '../errors/fields.ts'
import { isBanned } from '../people/banned.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { codeRequestAddress } from './code-request.ts'

const logger = createLogger('sign-in')

/** Context of the Better Auth `before` hook. */
export interface KnownEmailContext {
  path?: string
  body?: unknown
  context: { internalAdapter: { findUserByEmail: (email: string) => Promise<{ user: unknown } | null> } }
  error: (status: 'FORBIDDEN', body: { message: string; code: string }) => Error
}

/**
 * Check for the Better Auth `before` hook: no code is sent to a person who is not in the portal or to a blocked
 * one, and the form says why. The refusal reveals whether the address is in the portal: where that is a secret,
 * the check is not installed.
 */
export async function refuseUnknownEmail({ path, body, context, error }: KnownEmailContext): Promise<void> {
  const address = codeRequestAddress({ ...(path !== undefined && { path }), body })
  if (address === undefined) return
  const found = await context.internalAdapter.findUserByEmail(address)
  if (found === null) {
    /* A typo is most often in the domain, and the address itself is personal data. */
    logger.info('код не отправлен: адреса нет в портале', { domain: address.split('@')[1] })
    throw error('FORBIDDEN', {
      code: 'EMAIL_NOT_ALLOWED',
      message: 'Этой почты нет в портале. Проверьте, нет ли опечатки, или попросите доступ у администратора',
    })
  }
  if (isFields(found.user) && isBanned(found.user)) {
    throw error('FORBIDDEN', { code: 'BANNED_USER', message: 'Пользователь деактивирован' })
  }
}
