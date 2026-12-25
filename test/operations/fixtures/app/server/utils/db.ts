import { createOperations } from '@mttzzz/nuxt-stack/operations'
import { eq } from 'drizzle-orm'
import { integer, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

export const db = drizzle({ client: postgres(process.env.POSTGRES_URL!, { prepare: false }) })

export const { runOnce, runOnceInTransaction, replayOperation } = createOperations({ db })

const orders = pgTable('orders', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  ranBy: text('ran_by').notNull(),
  length: integer('length'),
})

const server = process.env.FIXTURE_NAME ?? ''

export async function insertOrder(on: Pick<typeof db, 'insert'>, name: string): Promise<number> {
  const [order] = await on.insert(orders).values({ name, ranBy: server }).returning({ id: orders.id })
  return order!.id
}

/* `answeredBy` is who built the response, `ranBy` is who did the work. */
export async function readOrder(id: number) {
  const [order] = await db.select().from(orders).where(eq(orders.id, id))
  return { id, name: order!.name, ranBy: order!.ranBy, answeredBy: server }
}

/** Keeps the work running for as long as the process or the request says. */
export async function hold(name: string, delayMs = 0): Promise<void> {
  process.stdout.write(`работа «${name}» начата\n`)
  await Bun.sleep(Number(process.env.FIXTURE_HOLD_MS ?? delayMs))
}
