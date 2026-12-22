import { isDatabaseQueryFailure } from '../postgres/errors.ts'
import { rootCauseMessage } from '../postgres/root-cause.ts'
import type { Logger } from '../sentry/runtime/logger.ts'

/* ЖУРНАЛ BETTER AUTH. Исключения своих ручек и хуков он ловит сам и только пишет в лог: до хука ошибок Nitro они не доходят, и без
   этого обработчика Sentry о них не узнал бы. warn и error логгера — события Sentry, поэтому три штатных исхода понижены до
   info. Якоря точечные: всё остальное идёт своим уровнем. */

export type BetterAuthLogHandler = (
  level: 'debug' | 'info' | 'warn' | 'error',
  message: string,
  ...args: unknown[]
) => void

/* Пишется раз за жизнь процесса, на первый запрос мимо шлюза (проба пода): так после каждой выкатки. */
const RATE_LIMIT_IP_WARNING = 'Rate limiting could not determine a client IP'

/* Отказ чтения сессии. Пока база не отвечает, он приходит на каждый запрос, а о самом сбое сообщает проект. */
const SESSION_READ_FAILURE = 'INTERNAL_SERVER_ERROR'

const REFUSED_ADDRESS = /^Invalid (?:origin|\w+URL): (?<address>.+)$/su

/* Текст отказа несёт клиент, причину сбоя — драйвер: длина обоих ничем не ограничена. */
const MAX_CHARS = 200

export function createBetterAuthLogHandler({
  logger,
  publicOrigin,
}: {
  logger: Logger
  /** Публичный адрес приложения (`https://example.com`). */
  publicOrigin: string
}): BetterAuthLogHandler {
  const { origin } = new URL(publicOrigin)
  return (level, message, ...args) => {
    if (level === 'warn' && message.startsWith(RATE_LIMIT_IP_WARNING)) {
      logger.info(message, ...args)
      return
    }
    if (level === 'error') {
      /* Чужой Origin или адрес возврата прислал клиент, и 403 — штатный ответ. Отказ собственному адресу остаётся ошибкой: значит,
         настройка с ним разошлась, и войти не может никто. */
      const refused = REFUSED_ADDRESS.exec(message)?.groups?.address
      if (refused !== undefined && URL.parse(refused)?.origin !== origin) {
        logger.info(message.slice(0, MAX_CHARS))
        return
      }
      const failure = message === SESSION_READ_FAILURE ? args.find(isDatabaseQueryFailure) : undefined
      if (failure !== undefined) {
        logger.info(`сбой базы при чтении сессии: ${rootCauseMessage(failure).slice(0, MAX_CHARS)}`)
        return
      }
    }
    logger[level](message, ...args)
  }
}
