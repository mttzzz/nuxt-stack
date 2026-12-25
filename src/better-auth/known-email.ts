/* КОД НЕЗНАКОМОМУ АДРЕСУ. С `disableSignUp` Better Auth письма ему не шлёт, а отвечает успехом: форма обещает код, и человек с опечаткой в
   адресе ищет его в «Спаме». */

import { isFields } from '../errors/fields.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { codeRequestAddress } from './code-request.ts'

const logger = createLogger('sign-in')

/** Контекст хука `before` Better Auth. */
export interface KnownEmailContext {
  path?: string
  body?: unknown
  context: { internalAdapter: { findUserByEmail: (email: string) => Promise<{ user: unknown } | null> } }
  error: (status: 'FORBIDDEN', body: { message: string; code: string }) => Error
}

/* Срок бана вышел — плагин `admin` снимет его сам, при входе. */
function isBanned(user: unknown): boolean {
  if (!isFields(user) || user.banned !== true) return false
  const { banExpires } = user
  const isTimed = banExpires instanceof Date || typeof banExpires === 'string'
  return !isTimed || new Date(banExpires).getTime() > Date.now()
}

/**
 * Проверка для хука `before` Better Auth: человеку, которого в портале нет, и заблокированному код не уходит, и форма говорит почему.
 * Отказ выдаёт, есть ли адрес в портале: где это тайна, проверку не ставят.
 */
export async function refuseUnknownEmail({ path, body, context, error }: KnownEmailContext): Promise<void> {
  const address = codeRequestAddress({ ...(path !== undefined && { path }), body })
  if (address === undefined) return
  const found = await context.internalAdapter.findUserByEmail(address)
  if (found === null) {
    /* Опечатка чаще всего в домене, а сам адрес — личные данные. */
    logger.info('код не отправлен: адреса нет в портале', { domain: address.split('@')[1] })
    throw error('FORBIDDEN', {
      code: 'EMAIL_NOT_ALLOWED',
      message: 'Этой почты нет в портале. Проверьте, нет ли опечатки, или попросите доступ у администратора',
    })
  }
  if (isBanned(found.user)) throw error('FORBIDDEN', { code: 'BANNED_USER', message: 'Пользователь деактивирован' })
}
