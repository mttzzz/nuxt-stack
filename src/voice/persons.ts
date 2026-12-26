/* WHAT HOLDS A PERSON: their messages, what they wrote, what they have seen. Deleting a person and making two logins one go over the same
   places. Uploads they have not sent are not among them: those go by themselves within a day. */

import { eq, inArray, type SQL, sql } from 'drizzle-orm'

import type { TransactionOf, VoiceDatabase } from './core.ts'
import { announcements, announcementViews, fulfilled, messages, replies, seen } from './schema.ts'

type Tx = TransactionOf<VoiceDatabase>

/* A version is compared by its day and then its number, not as text. */
const order = (version: SQL): SQL => sql`(split_part(${version}, '-', 1), split_part(${version}, '-', 2)::int)`
const isNewer = sql`${order(sql`excluded.version`)} > ${order(sql`${seen.version}`)}`

/** The news a person has seen never go back to an older version. True when the mark has moved. */
export async function markSeen(db: VoiceDatabase, person: string, version: string): Promise<boolean> {
  const moved = await db
    .insert(seen)
    .values({ person, version })
    .onConflictDoUpdate({ target: seen.person, set: { version: sql`excluded.version` }, setWhere: isNewer })
    .returning({ person: seen.person })
  return moved.length > 0
}

/** The person's messages go with their replies and files (`./migrate.ts` releases the objects), and their marks. What they wrote to others
 *  as the team stays, without their name. */
export async function forgetPerson(tx: Tx, person: string): Promise<void> {
  const gone = await tx.delete(messages).where(eq(messages.person, person)).returning({ id: messages.id })
  if (gone.length > 0) {
    await tx.delete(fulfilled).where(
      inArray(
        fulfilled.messageId,
        gone.map(({ id }) => id),
      ),
    )
  }
  await tx.delete(seen).where(eq(seen.person, person))
  await tx.delete(announcementViews).where(eq(announcementViews.person, person))
  await tx.update(replies).set({ author: null }).where(eq(replies.author, person))
  await tx.update(announcements).set({ startedBy: null }).where(eq(announcements.startedBy, person))
}

/** Everything of `from` becomes `to`'s. Files stay where they were uploaded and go with their messages as before. */
export async function movePerson(tx: Tx, from: string, to: string): Promise<void> {
  /* Moved onto themselves, the marks below would be deleted as the other's. */
  if (from === to) return
  await tx.update(messages).set({ person: to }).where(eq(messages.person, from))
  await tx.update(replies).set({ author: to }).where(eq(replies.author, from))
  await tx.update(announcements).set({ startedBy: to }).where(eq(announcements.startedBy, from))
  await tx.execute(sql`
    insert into ${seen} (person, version) select ${to}, version from ${seen} where person = ${from}
    on conflict (person) do update set version = excluded.version where ${isNewer}`)
  await tx.delete(seen).where(eq(seen.person, from))
  /* A launch both have seen keeps one view. */
  await tx.execute(sql`
    insert into ${announcementViews} (announcement_id, person, seen_at)
    select announcement_id, ${to}, seen_at from ${announcementViews} where person = ${from}
    on conflict do nothing`)
  await tx.delete(announcementViews).where(eq(announcementViews.person, from))
}
