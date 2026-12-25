import { defineHandler, getQuery } from 'nitro/h3'

import { pool } from '../pool'

/* A request that waits for someone else's response and then goes to the database. */
export default defineHandler(async (event) => {
  const { id, ms } = getQuery(event)
  process.stdout.write(`start ${id}\n`)
  await Bun.sleep(Number(ms))
  return { id, poolOpen: pool.open }
})
