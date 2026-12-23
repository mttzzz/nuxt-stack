/* Что логгер пишет в журнал контейнера: одна запись — одна строка. Запускает logger.test.ts, с NODE_ENV=production. */
import { createLogger } from '../../../src/sentry/runtime/logger.ts'
import { BOT_URL } from './secrets.ts'

const logger = createLogger('jobs')
function sendMail(): Error {
  return new TypeError('не ушло', { cause: new Error('порт закрыт') })
}

logger.info('поля', { a: 1, b: { c: 2 }, list: [1, 2], text: 'две\nстроки' }, 'и 100%% %s')
logger.warn('текст\n  в две строки')
logger.error('упало', sendMail(), { attempt: 2 })
logger.warn('ошибка в поле', { error: sendMail() })
/* Второй адрес обрезан, как в поле `error` из 200 знаков: закрывающей кавычки нет. */
logger.info(
  'секрет',
  Object.assign(new Error('Unable to connect'), { path: BOT_URL }),
  `[GET] ${JSON.stringify(BOT_URL).slice(0, -8)}`,
  {
    attempt: 3,
  },
)
logger.debug('в проде молчит')
