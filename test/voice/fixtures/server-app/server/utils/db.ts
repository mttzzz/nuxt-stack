import { pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

export const people = pgTable('people', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  note: text('note'),
})

export const db = drizzle({ client: postgres(process.env.POSTGRES_URL!, { prepare: false, onnotice: () => {} }) })
