import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import { db } from '../utils/db'
import { teams } from '../utils/schema'

export default defineAuthenticatedEventHandler(() => db.select().from(teams))
