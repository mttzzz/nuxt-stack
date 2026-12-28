import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { sql } from 'drizzle-orm'

import { db } from '../utils/db'

export default defineAuthenticatedEventHandler(() => db.execute(sql`select id, name from people`))
