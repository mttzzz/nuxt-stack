/* A transaction of the package's own gives up on a row soon, well under `deadlock_timeout`: a project's transaction may hold the person's
   row and wait for a link of ours, while ours holds the link and waits for that row — a circle Postgres would end by aborting either. */

import { sql } from 'drizzle-orm'

import { isLockTimeout } from '../../postgres/sql-state.ts'
import type { TelegramDatabase, TransactionOf } from './options.ts'

export const PATIENCE = sql`set local lock_timeout = '300ms'`
const ATTEMPTS = 10

/** A transaction of its own that lets go of its rows when it has to wait for one, and goes again. */
export async function patiently<Db extends TelegramDatabase, Result>(
  db: Db,
  work: (tx: TransactionOf<Db>) => Promise<Result>,
  attempt = 1,
): Promise<Result> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(PATIENCE)
      return work(tx)
    })
  } catch (error) {
    if (attempt === ATTEMPTS || !isLockTimeout(error)) throw error
    return patiently(db, work, attempt + 1)
  }
}
