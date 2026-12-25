import { runChecks } from '@mttzzz/nuxt-stack/checks'
import { createPostgresClient } from '@mttzzz/nuxt-stack/postgres'
import { drizzle } from 'drizzle-orm/postgres-js'

import checks from '../checks'

const db = drizzle({ client: createPostgresClient({ applicationName: 'fixture' }) })

export const runNightly = () => runChecks({ db, checks })
