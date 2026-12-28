import { defineRealtime } from '@mttzzz/nuxt-stack/realtime'

import { tables } from './realtime-tables'
import { db } from './utils/db'

export default defineRealtime({
  db,
  tables,
  circles: ({ user }) => (user.id === 'admin' ? ['group/staff'] : []),
  items: { claims: () => true },
})
