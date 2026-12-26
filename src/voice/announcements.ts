/* AN ENTRY SHOWN ONCE IN A WINDOW. The text is in the news files, the database holds the launch and who has seen it. At most one launch is
   open; it ends by itself after thirty days. The time is the database's: a pod's clock does not move the end. */

import { and, desc, eq, gt, isNull, notExists, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'

import type { SessionUser } from '../access/index.ts'
import { badRequestAppError, conflictAppError, conflictFromUnique, notFoundAppError } from '../errors/server.ts'
import { entryOf, fullOf, newsFor, personOf, type VoiceDatabase, type VoiceOptions } from './core.ts'
import { announcements, announcementViews } from './schema.ts'
import type { NewsFile, VoiceAnnouncement, VoiceLaunch } from './types.ts'

/* Hours, not days: Postgres adds days by the calendar of the session's time zone. */
const HOURS = 30 * 24
const LAUNCHES = 50

/** The launch the person is still to see: open, of a version they have not seen in any launch, and not their own one. */
export async function openLaunch(
  db: VoiceDatabase,
  person: string,
): Promise<{ id: number; version: string } | undefined> {
  const earlier = alias(announcements, 'earlier')
  const [open] = await db
    .select({ id: announcements.id, version: announcements.version })
    .from(announcements)
    .where(
      and(
        isNull(announcements.endedAt),
        gt(announcements.expiresAt, sql`now()`),
        sql`${announcements.startedBy} is distinct from ${person}`,
        notExists(
          db
            .select({ one: sql`1` })
            .from(announcementViews)
            .innerJoin(earlier, eq(earlier.id, announcementViews.announcementId))
            .where(and(eq(announcementViews.person, person), eq(earlier.version, announcements.version))),
        ),
      ),
    )
  return open
}

/** The window of a launch, when its entry is among those the person may see. */
export function windowOf(
  entries: readonly NewsFile[],
  open: { id: number; version: string } | undefined,
): VoiceAnnouncement | undefined {
  const entry = open && entries.find(({ version }) => version === open.version)
  return entry && { ...fullOf(entry), id: open.id }
}

/** Counts the showing before the window opens: true for exactly one tab of the person, and not for a launch withdrawn meanwhile. */
export async function claimShowing(
  db: VoiceDatabase,
  user: SessionUser,
  audiences: VoiceOptions['audiences'],
  id: number,
): Promise<boolean> {
  const person = personOf(user)
  const open = await openLaunch(db, person)
  if (open?.id !== id || !windowOf(await newsFor(user, audiences), open)) return false
  const counted = await db
    .insert(announcementViews)
    .values({ announcementId: id, person })
    .onConflictDoNothing()
    .returning({ id: announcementViews.announcementId })
  return counted.length > 0
}

/** The latest launches, the newest first, with how many people have seen each. */
export async function launches(db: VoiceDatabase): Promise<VoiceLaunch[]> {
  const rows = await db
    .select({
      id: announcements.id,
      version: announcements.version,
      startedAt: announcements.startedAt,
      expiresAt: announcements.expiresAt,
      endedAt: announcements.endedAt,
      status: sql<VoiceLaunch['status']>`
        case when ${announcements.expiresAt} <= coalesce(${announcements.endedAt}, now()) then 'expired'
          when ${announcements.endedAt} is null then 'active'
          else ${announcements.endReason} end`,
      shown: sql<number>`count(${announcementViews.person})::int`,
    })
    .from(announcements)
    .leftJoin(announcementViews, eq(announcementViews.announcementId, announcements.id))
    .groupBy(announcements.id)
    .orderBy(desc(announcements.id))
    .limit(LAUNCHES)
  return rows.map(({ startedAt, expiresAt, endedAt, ...row }) => {
    const entry = entryOf(row.version)
    return {
      ...row,
      entry: entry ? { version: entry.version, date: entry.date, title: entry.title } : null,
      startedAt: startedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      endedAt: endedAt?.toISOString() ?? null,
    }
  })
}

/** Launches an entry; the launch open before it is closed as replaced. */
export async function launch(db: VoiceDatabase, version: string, person: string): Promise<void> {
  if (entryOf(version) === undefined) throw badRequestAppError('Такой записи нет в ленте обновлений')
  try {
    await db.transaction(async (tx) => {
      const [open] = await tx
        .select({
          id: announcements.id,
          version: announcements.version,
          isLive: sql<boolean>`${announcements.expiresAt} > now()`,
        })
        .from(announcements)
        .where(isNull(announcements.endedAt))
        .for('update')
      if (open?.isLive && open.version === version) throw conflictAppError('Эта запись уже показывается')
      if (open) {
        await tx
          .update(announcements)
          .set({ endedAt: sql`now()`, endReason: 'replaced' })
          .where(eq(announcements.id, open.id))
      }
      await tx
        .insert(announcements)
        .values({ version, expiresAt: sql`now() + make_interval(hours => ${HOURS}::int)`, startedBy: person })
    })
  } catch (error) {
    /* Two launches at once: the index of the open one lets one through. */
    throw conflictFromUnique(error, { announcements_one_open: 'Анонс уже запускается — обновите страницу' }) ?? error
  }
}

export async function withdraw(db: VoiceDatabase, id: number): Promise<void> {
  const withdrawn = await db
    .update(announcements)
    .set({ endedAt: sql`now()`, endReason: 'withdrawn' })
    .where(and(eq(announcements.id, id), isNull(announcements.endedAt), gt(announcements.expiresAt, sql`now()`)))
    .returning({ id: announcements.id })
  if (withdrawn.length === 0) throw notFoundAppError('Действующего анонса нет')
}
