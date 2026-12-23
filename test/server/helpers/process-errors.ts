import { captureProcessErrors } from '../../../src/server/process-errors.ts'
import { BOT_URL } from '../../sentry/helpers/secrets.ts'

/* Процесс для process-errors.test.ts: две необработанные ошибки подряд, после каждой процесс обязан жить. */
captureProcessErrors((error, { tags }) => {
  process.stdout.write(`${tags.join()}: ${error.name}\n`)
})

// oxlint-disable-next-line typescript/no-floating-promises -- в этом и проверка: отказ никто не ловит
Promise.reject(
  new TypeError('не ушло', {
    cause: Object.assign(new Error('Unable to connect'), { path: BOT_URL, token: 's3-cr-et' }),
  }),
)
setTimeout(() => {
  throw new RangeError('GET https://api.example.com/a?api_key=s3-cr-et failed')
}, 10)
setTimeout(() => process.stdout.write('жив\n'), 50)
