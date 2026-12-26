/* «ЧТО НОВОГО» AND «СКАЗАТЬ, ЧТО НЕУДОБНО», the server: `server/voice.ts` of a project gives what only it knows, the module registers the
   routes and the tick (`./setup.ts`). Loads in `bun test`: the news come from the build's plugin. */

import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { EventHandler } from 'nitro/h3'

import { allows, type SessionUser } from '../access/index.ts'
import { createUploads } from '../uploads/index.ts'
import { fileRule } from '../uploads/rules.ts'
import { pendingAnnouncement } from './announcements.ts'
import { cardOf, newsFor, personOf, quiet, type VoiceDatabase, type VoiceOptions } from './core.ts'
import type { RouteName } from './route-table.ts'
import { createRoutes } from './routes.ts'
import { announcements, announcementViews, fulfilled, messages, PURPOSE, replies, seen } from './schema.ts'
import { everyMinute, tick } from './tick.ts'
import { FILE_MAX_MB, type VoiceSummary } from './types.ts'

export type { TransactionOf, VoiceDatabase, VoiceNotice, VoiceOptions, VoicePersonRecord } from './core.ts'

const FILE_RULE = fileRule({ maxMb: FILE_MAX_MB })
/* What one person may upload in a day and not send: several messages of the largest kind, sent again after failures. */
const UNSENT = { files: 150, maxMb: 2_000 }
const CARDS = 20

export interface Voice {
  /** All the menu needs, for a project's first read: `voice.summary(event.context.user, event.context.session)`. */
  summary: (user: SessionUser, session: { impersonatedBy: string | null }) => Promise<VoiceSummary>
  /** A person is deleted: their messages with the replies and files, and their marks. */
  forget: (personId: string) => Promise<void>
  /** The module's: the handler of each route. */
  routes: Record<RouteName, EventHandler>
  /** The module's: one pass of the tick, and the tick itself, once a minute; `start` returns the way to stop it. */
  tick: () => Promise<void>
  start: () => () => void
}

/**
 * `server/voice.ts`:
 *
 *     export default defineVoice({ db, team: 'Команда портала', people, answers: answerPeople, storage, tell })
 */
export function defineVoice<Db extends VoiceDatabase>(options: VoiceOptions<Db>): Voice {
  const { db, team, answers, audiences, storage } = options
  const uploads =
    storage &&
    createUploads({
      db,
      storage,
      relayUrl: '/api/voice/relay',
      purposes: {
        [PURPOSE]: {
          rule: FILE_RULE,
          folder: (person: string) => `${PURPOSE}/${person}`,
          unwritten: UNSENT,
          isPrivate: true,
        },
      },
    })

  async function summary(user: SessionUser, session: { impersonatedBy: string | null }): Promise<VoiceSummary> {
    const person = personOf(user)
    const entries = newsFor(user, audiences)
    const count = sql<number>`count(*)::int`
    return quiet(async () => {
      const [[mark], [unread], waiting, announcement] = await Promise.all([
        db.select({ version: seen.version }).from(seen).where(eq(seen.person, person)),
        db
          .select({ count })
          .from(replies)
          .innerJoin(messages, eq(messages.id, replies.messageId))
          .where(and(eq(messages.person, person), eq(replies.isTeam, true), isNull(replies.readAt))),
        allows(answers, user) ? db.select({ count }).from(messages).where(eq(messages.state, 'open')) : undefined,
        pendingAnnouncement(db, user, audiences),
      ])
      return {
        news: entries.slice(0, CARDS).map(cardOf),
        total: entries.length,
        seen: mark?.version ?? null,
        unread: unread!.count,
        ...(waiting && { waiting: waiting[0]!.count }),
        hasFiles: storage?.isConfigured() ?? false,
        ...(announcement && { announcement }),
        team,
        person,
        isVisit: typeof session.impersonatedBy === 'string',
      }
    })
  }

  async function forget(personId: string): Promise<void> {
    await quiet(() =>
      db.transaction(async (tx) => {
        /* The files go with their messages, and their objects to the next clean-up: `./migrate.ts`. */
        const gone = await tx.delete(messages).where(eq(messages.person, personId)).returning({ id: messages.id })
        if (gone.length > 0) {
          await tx.delete(fulfilled).where(
            inArray(
              fulfilled.messageId,
              gone.map(({ id }) => id),
            ),
          )
        }
        await tx.delete(seen).where(eq(seen.person, personId))
        await tx.delete(announcementViews).where(eq(announcementViews.person, personId))
        /* What the person wrote to others as the team stays, without their name. */
        await tx.update(replies).set({ author: null }).where(eq(replies.author, personId))
        await tx.update(announcements).set({ startedBy: null }).where(eq(announcements.startedBy, personId))
      }),
    )
  }

  const collect = () => (uploads && storage.isConfigured() ? uploads.collect() : Promise.resolve())
  const pass = () => tick(options, uploads && collect)

  return {
    summary,
    forget,
    routes: createRoutes({ options, uploads, summary }),
    tick: pass,
    start: () => everyMinute(pass),
  }
}
