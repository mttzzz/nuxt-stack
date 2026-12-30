/* What the logger writes to the container log: one record, one line. Run by logger.test.ts, with NODE_ENV=production. */
import { createLogger } from '../../../src/sentry/runtime/logger.ts'
import { installLineConsole } from '../../../src/sentry/runtime/utils/line-console.ts'
import { BOT_URL } from './secrets.ts'

const logger = createLogger('jobs')
function sendMail(): Error {
  return new TypeError('не ушло', { cause: new Error('порт закрыт') })
}

logger.info('поля', { a: 1, b: { c: 2 }, list: [1, 2], text: 'две\nстроки' }, 'и 100%% %s')
logger.warn('текст\n  в две строки')
logger.error('упало', sendMail(), { attempt: 2 })
logger.warn('ошибка в поле', { error: sendMail() })
/* The second address is cut off, as in a 200-character `error` field: there is no closing quote. */
logger.info(
  'секрет',
  Object.assign(new Error('Unable to connect'), { path: BOT_URL }),
  `[GET] ${JSON.stringify(BOT_URL).slice(0, -8)}`,
  {
    attempt: 3,
  },
)
logger.debug('в проде молчит')

installLineConsole()
console.error('не записано: %s', Object.assign(new Error('invalid value "a\nb" for "Mon"'), { code: '22007' }))
