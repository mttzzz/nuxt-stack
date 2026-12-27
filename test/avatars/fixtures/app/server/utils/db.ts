import { pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

export const people = pgTable('people', { id: text('id').primaryKey(), image: text('image') })
export const salons = pgTable('salons', { id: text('id').primaryKey(), image: text('image') })

/* What the tests count: every statement the server sends, and every request for a picture it gets. */
export const counted = { queries: 0, pictures: 0 }

export const client = postgres(process.env.POSTGRES_URL!, {
  prepare: false,
  onnotice: () => {},
  debug: () => {
    counted.queries += 1
  },
})
export const db = drizzle({ client })
