import { conflictAppError, createAppError } from '@mttzzz/nuxt-stack/errors/server'
import { defineHandler, readBody } from 'nuxt/server'

import { db, hold, insertOrder, readOrder, runOnce } from '../utils/db'

/* What has already happened to the order with this name: each failure happens once. */
const failed = new Set<string>()
const refused = new Set<string>()
const attempts = new Map<string, number>()

export default defineHandler(async (event) => {
  const body = await readBody<{
    name: string
    delayMs?: number
    brokenReply?: boolean
    sessionDownOnRepeat?: boolean
    refusedOnce?: boolean
  }>(event)
  const attempt = (attempts.get(body!.name) ?? 0) + 1
  attempts.set(body!.name, attempt)
  /* The entry wrapper failed to read the session: a refusal before `runOnce`, while the key
     may already have work done. */
  if (body!.sessionDownOnRepeat && attempt === 2) {
    throw createAppError({ statusCode: 503, message: 'Сессию не прочитать', code: 'SESSION_UNAVAILABLE' })
  }
  return runOnce(event, {
    userId: 'u1',
    body,
    run: async () => {
      if (body!.refusedOnce && !refused.has(body!.name)) {
        refused.add(body!.name)
        throw conflictAppError('Склад пуст')
      }
      await hold(body!.name, body!.delayMs)
      return insertOrder(db, body!.name)
    },
    reply: (id) => {
      /* The sign-in wrapper failed to read the session: a refusal before `runOnce`, while the key
         may already have work done. */
      if (body!.brokenReply && !failed.has(body!.name)) {
        failed.add(body!.name)
        throw new Error('соединение умерло')
      }
      return readOrder(id)
    },
  })
})
