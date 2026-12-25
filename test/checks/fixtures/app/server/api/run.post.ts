import { flush } from '@sentry/bun'
import { defineHandler } from 'nitro/h3'

import { runNightly } from '../utils/run-checks'

/* Прогон мимо очереди: она двух разом не пустила бы. К ответу его события уже у приёмника. */
export default defineHandler(async () => {
  const report = await runNightly()
  await flush(5_000)
  return report
})
