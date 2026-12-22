import { defineHandler, getQuery } from 'nitro/h3'

import { pool } from '../pool'

/* Запрос, который ждёт чужого ответа, а потом идёт в базу. */
export default defineHandler(async (event) => {
  const { id, ms } = getQuery(event)
  process.stdout.write(`start ${id}\n`)
  await Bun.sleep(Number(ms))
  return { id, poolOpen: pool.open }
})
