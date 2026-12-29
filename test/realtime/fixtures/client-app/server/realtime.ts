import { defineRealtime } from '@mttzzz/nuxt-stack/realtime'

import type { Topics } from '../shared/topics'

export default defineRealtime<Topics>({
  circles({ user }) {
    if (user.id.startsWith('lone')) return []
    return user.id.startsWith('places') ? ['group/north', 'group/south'] : ['group/team']
  },
  items: { claims: (_user, id) => id !== '13', tasks: () => true },
})
