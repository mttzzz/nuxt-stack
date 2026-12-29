import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { sql } from 'drizzle-orm'
import { getCookie } from 'nitro/h3'

import realtime from '../realtime'
import { db } from '../utils/db'

const read = () =>
  db.execute<{ id: number; name: string }>(
    sql`with all_of_them as (select id, name from partners) select * from all_of_them order by id`,
  )
/* In the memory of the pod, warmed anew when it hears that a partner has changed, which is later than the change itself. */
let kept: Promise<Awaited<ReturnType<typeof read>>> | undefined
const warm = () => (kept = Promise.resolve(read()))
realtime.onRows('partners', () => void warm())

export default defineAuthenticatedEventHandler(async (event) => {
  /* Slower than any reader waits, while a partner stands changed. */
  if (getCookie(event, 'stuck')) {
    const names = [...(await read())].map(({ name }) => name)
    if (!['Ромашка', 'Василёк'].every((name) => names.includes(name))) await Bun.sleep(45_000)
  }
  const rows = await (kept ?? warm())
  return {
    /* New at every read: neither may hide that a partner has changed and the tab was not told. */
    at: new Date().toISOString(),
    rows: [...rows].map((row) => ({ ...row, logo: `/files/${String(row.id)}?sign=${crypto.randomUUID()}` })),
  }
})
