import { type Changed, defineRealtime, type Told } from '@mttzzz/nuxt-stack/realtime'
import { eq } from 'drizzle-orm'

import { tables } from './realtime-tables'
import { db, members } from './utils/db'

interface Topics {
  shifts: Changed<{ group: string; days: string[] }>
  settings: Changed
  notice: Told<{ id: string; unread: number }>
}

const teamsOf = async (person: string): Promise<string[]> => {
  const rows = await db.select({ team: members.team }).from(members).where(eq(members.person, person))
  return rows.map(({ team }) => team)
}

export default defineRealtime<Topics, 'settings'>({
  db,
  tables,
  circles: async ({ user }) => (await teamsOf(user.id)).map((team) => `group/${team}` as const),
  items: { claim: async (user, id) => (await teamsOf(user.id)).includes(`claims-${id}`) },
  toAll: { settings: 'the menu of everybody depends on it' },
})
