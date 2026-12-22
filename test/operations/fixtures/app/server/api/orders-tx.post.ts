import { defineHandler, readBody } from 'nitro/h3'

import { hold, insertOrder, readOrder, runOnceInTransaction } from '../utils/db'

export default defineHandler(async (event) => {
  const body = await readBody<{ name: string }>(event)
  return runOnceInTransaction(event, {
    userId: 'u1',
    body,
    run: async (tx) => {
      const id = await insertOrder(tx, body!.name)
      await hold(body!.name)
      return id
    },
    reply: readOrder,
  })
})
