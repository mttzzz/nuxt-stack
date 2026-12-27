import { pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

export const users = pgTable('users', { id: text('id').primaryKey(), telegramId: text('telegram_id') })

export const db = drizzle({ client: postgres(process.env.POSTGRES_URL!, { prepare: false, onnotice: () => {} }) })
