import { defineReadiness } from '@mttzzz/nuxt-stack/server/readiness'

import { sql } from '../../db'

export default defineReadiness({ db: () => sql`select 1` })
