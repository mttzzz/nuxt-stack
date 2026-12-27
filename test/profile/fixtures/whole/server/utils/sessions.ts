import { createSessions } from '@mttzzz/nuxt-stack/sessions'

import { db, schema } from './db'

export const sessions = createSessions({ db, table: schema.session, onEnded: () => {} })
