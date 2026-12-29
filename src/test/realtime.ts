/* LIVE DATA IN THE TESTS OF A PORTAL. The reader keeps to a pace of 800 circles a second, and a message to everybody counts as two hundred:
   a test that has made its people and rights would wait for seconds until its own change is told. */

import { setTimeout as sleep } from 'node:timers/promises'

import { sql } from 'drizzle-orm'

import { type ChangesDatabase, rowOf } from '../realtime/changes/reader.ts'
import { LOG, READER } from '../realtime/changes/schema.ts'

const LOOK_MS = 20
/* The server of the stand looks four times a second. */
const PATIENCE_MS = 30_000

const log = sql.raw(LOG)
const reader = sql.raw(READER)

/**
 * Has the server of the stand tell of the changed rows without its pace. Resolves when everything committed before the call has been told: a
 * tab hears of it a moment later. `db`: any drizzle instance on the database of the stand. For tests alone.
 */
export async function settled(db: Pick<ChangesDatabase, 'execute'>): Promise<void> {
  const deadline = performance.now() + PATIENCE_MS
  const now = await rowOf<{ snapshot: string }>(db.execute(sql`select pg_current_snapshot()::text as snapshot`))
  for (;;) {
    /* Each pass sets the pace anew. A reader nobody has moved for ten minutes has everybody read again first. */
    const found = await rowOf<{ isTold: boolean }>(
      db.execute(sql`
        with hurried as (update ${reader} set free_at = now() where free_at > now())
        select saved_at > now() - interval '10 minutes' and not exists (
          select from ${log} where tx >= pg_snapshot_xmin(cursor)
            and pg_visible_in_snapshot(tx, ${now!.snapshot}::text::pg_snapshot) and not pg_visible_in_snapshot(tx, cursor)
        ) as "isTold" from ${reader}`),
    )
    if (found?.isTold === true) return
    if (performance.now() > deadline) {
      throw new Error(
        `[nuxt-stack] settled: changed rows are not told for ${String(PATIENCE_MS / 1000)} s — is the server of the stand up, on this very database?`,
      )
    }
    await sleep(LOOK_MS)
  }
}
