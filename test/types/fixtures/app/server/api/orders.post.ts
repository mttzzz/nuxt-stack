import { createOperations, operationKey } from '@mttzzz/nuxt-stack/operations'
import { drizzle } from 'drizzle-orm/postgres-js'
import { defineHandler } from 'nuxt/server'

const { replayOperation, runOnce, runOnceInTransaction } = createOperations({
  db: drizzle.mock(),
})

/* The `nuxt/server` event is narrower than the h3 event: even this one is enough for the operation key. */
export default defineHandler(async (event) => {
  const ready = await replayOperation(event, { userId: 'u1', reply: (id: string) => ({ id }) })
  if (ready !== undefined) return ready
  await runOnceInTransaction(event, { userId: 'u1', run: () => Promise.resolve('o1') })
  return runOnce(event, {
    userId: operationKey(event) ?? 'u1',
    run: () => Promise.resolve('o1'),
    reply: (id) => ({ id }),
  })
})
