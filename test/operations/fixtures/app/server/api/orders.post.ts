import { defineHandler, readBody } from 'nitro/h3'

import { db, hold, insertOrder, readOrder, runOnce } from '../utils/db'

const failed = new Set<string>()

export default defineHandler(async (event) => {
  const body = await readBody<{ name: string; delayMs?: number; brokenReply?: boolean }>(event)
  return runOnce(event, {
    userId: 'u1',
    body,
    run: async () => {
      await hold(body!.name, body!.delayMs)
      return insertOrder(db, body!.name)
    },
    reply: (id) => {
      /* Чтение после записи, один раз упавшее на мёртвом соединении. */
      if (body!.brokenReply && !failed.has(body!.name)) {
        failed.add(body!.name)
        throw new Error('соединение умерло')
      }
      return readOrder(id)
    },
  })
})
