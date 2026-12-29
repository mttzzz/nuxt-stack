import { createPostgresClient } from '@mttzzz/nuxt-stack/postgres'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'

export const claims = pgTable('claims', { id: integer().primaryKey(), title: text().notNull() })
export const db = drizzle({ client: createPostgresClient({ applicationName: 'live-lists' }) })
