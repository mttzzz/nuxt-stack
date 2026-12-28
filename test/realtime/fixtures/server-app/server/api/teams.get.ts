import { eq } from 'drizzle-orm'
import { defineHandler } from 'nitro/h3'

import realtime from '../realtime'
import { db, members } from '../utils/db'

/* A portal that keeps rows in the memory of its pods and drops them when they change. */
const kept = new Map<string, string[]>()
realtime.onRows('members', () => kept.clear())

export default defineHandler(async (event) => {
  const person = event.url.searchParams.get('person') ?? ''
  const known = kept.get(person)
  if (known) return { teams: known, isKept: true }
  const rows = await db.select({ team: members.team }).from(members).where(eq(members.person, person))
  const teams = rows.map(({ team }) => team)
  kept.set(person, teams)
  return { teams, isKept: false }
})
