import { defineHandler } from 'nitro/h3'

import { pool } from '../pool'

/* Ответ уходит сразу, а работа остаётся. */
export default defineHandler((event) => {
  event.waitUntil(
    Bun.sleep(700).then(() => {
      process.stdout.write(`после ответа, пул ${pool.open ? 'открыт' : 'закрыт'}\n`)
    }),
  )
  return { ok: true }
})
