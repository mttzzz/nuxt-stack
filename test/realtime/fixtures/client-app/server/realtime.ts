import { defineRealtime } from '@mttzzz/nuxt-stack/realtime'

import type { Topics } from '../shared/topics'

export default defineRealtime<Topics>({
  circles: ({ user }) => (user.id.startsWith('lone') ? [] : ['group/team']),
  items: { claims: (_user, id) => id !== '13' },
})
