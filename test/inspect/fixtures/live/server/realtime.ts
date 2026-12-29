import { defineRealtime } from '@mttzzz/nuxt-stack/realtime'

import { tables } from './realtime-tables'
import { db } from './utils/db'

const realtime = defineRealtime({
  db,
  tables,
  circles: ({ user }) => [
    ...(['north', 'south', 'west'] as const).map((office) => `group/office-${office}` as const),
    ...(user.id === 'admin' ? (['group/staff'] as const) : []),
  ],
  items: { claims: () => true },
})

realtime.onRows('seats', (ids) => void realtime.end(ids ?? []))

export default realtime
