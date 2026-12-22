import { createLogger } from '../../../src/sentry/runtime/logger.ts'
import { BOT_URL } from './secrets.ts'

/* Процесс для logger.test.ts: об одном и том же пишут в stderr сама консоль и логгер, после каждой записи — черта. */

/* Через `await` в своей функции: иначе у ошибки нет ни одного кадра, а с ним и строк исходника. */
async function failedFetch(): Promise<unknown> {
  try {
    return await fetch(BOT_URL)
  } catch (error) {
    return error
  }
}

const failed = await failedFetch()
const logger = createLogger('jobs')

for (const method of ['warn', 'error'] as const) {
  for (const args of [
    [failed],
    [new Error('не ушло', { cause: failed }), 'хвост'],
    [{ attempt: 2, error: new Error('не ушло', { cause: failed }), deep: { a: { b: { c: 1 } } } }],
    [new Error('без секретов', { cause: new RangeError('причина') }), { attempt: 2 }],
  ]) {
    console[method]('[jobs]', 'отправка', ...args)
    process.stderr.write('=====')
    logger[method]('отправка', ...args)
    process.stderr.write('=====')
  }
}
