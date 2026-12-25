import { defineHandler } from 'nitro/h3'

import { pool } from '../pool'

/* The response is sent immediately, but the work remains. */
export default defineHandler((event) => {
  event.waitUntil(
    Bun.sleep(700).then(() => {
      process.stdout.write(`после ответа, пул ${pool.open ? 'открыт' : 'закрыт'}\n`)
    }),
  )
  return { ok: true }
})
