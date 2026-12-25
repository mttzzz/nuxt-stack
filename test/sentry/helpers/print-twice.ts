import { createLogger } from '../../../src/sentry/runtime/logger.ts'
import { BOT_URL } from './secrets.ts'

/* Process for logger.test.ts: the console itself and the logger write the same things to stderr, with a divider line after each write. */

/* Via `await` in its own function: otherwise the error has not a single frame, nor the source lines that come with it. */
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
