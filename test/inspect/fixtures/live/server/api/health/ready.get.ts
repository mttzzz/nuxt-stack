import { defineReadiness } from '@mttzzz/nuxt-stack/server/readiness'
import { sql } from 'drizzle-orm'

import { db } from '../../utils/db'

export default defineReadiness({ db: () => db.execute(sql`select 1`) })
