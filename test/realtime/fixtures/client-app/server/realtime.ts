import { defineRealtime } from '@mttzzz/nuxt-stack/realtime'

import type { Topics } from '../shared/topics'
import { stand } from './utils/stand'

export default defineRealtime<Topics>({
  async circles({ user }) {
    if (user.id.startsWith('lone')) return []
    const own = stand.circles[user.id]
    if (stand.delays.circles) await new Promise((resolve) => setTimeout(resolve, stand.delays.circles))
    if (own) return own.map((name) => `group/${name}` as const)
    return user.id.startsWith('places') ? ['group/north', 'group/south'] : ['group/team']
  },
  items: { claims: (_user, id) => id !== '13', tasks: () => true },
})
