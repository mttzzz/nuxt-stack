import { createPostgresClient } from '@mttzzz/nuxt-stack/postgres'
import { drizzle } from 'drizzle-orm/postgres-js'

export const db = drizzle({ client: createPostgresClient({ applicationName: 'inspect-live' }) })
