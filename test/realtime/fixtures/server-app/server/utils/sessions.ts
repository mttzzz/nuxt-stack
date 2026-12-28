import { createSessions } from '@mttzzz/nuxt-stack/sessions'

import realtime from '../realtime'
import { db, session } from './db'

export const sessions = createSessions({
  db,
  table: session,
  onEnded: ({ userId, sessions: ended }) => realtime.end([userId, ...ended.map((row) => row.userId)]),
})
