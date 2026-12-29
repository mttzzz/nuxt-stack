/* «ЧТО НОВОГО» AND «СКАЗАТЬ, ЧТО НЕУДОБНО», the server: `server/voice.ts` of a project gives what only it knows, the module registers the
   routes and the tick (`./setup.ts`). Loads in `bun test`: the news come from the build's plugin. */

import { and, eq, isNull, sql } from 'drizzle-orm'
import type { EventHandler } from 'nitro/h3'

import { allows, type SessionUser } from '../access/index.ts'
import type { LivePart } from '../realtime/part.ts'
import { createUploads } from '../uploads/index.ts'
import { fileRule } from '../uploads/rules.ts'
import { openLaunch, windowOf } from './announcements.ts'
import {
  newsFor,
  personOf,
  quiet,
  summaryNews,
  type TransactionOf,
  type VoiceDatabase,
  type VoiceOptions,
} from './core.ts'
import { tables, TEAM } from './live.ts'
import { forgetPerson, movePerson } from './persons.ts'
import type { RouteName } from './route-table.ts'
import { createRoutes } from './routes.ts'
import { messages, PURPOSE, replies, seen } from './schema.ts'
import { everyMinute, tick } from './tick.ts'
import { FILE_MAX_MB, type VoiceSummary } from './types.ts'

export type { TransactionOf, VoiceDatabase, VoiceNotice, VoiceOptions, VoicePersonRecord } from './core.ts'
/* What the routes answer, for a project that changes it in its own code or tests. */
export type {
  InboxMessage,
  InboxPage,
  NewsCard,
  NewsEntry,
  NewsPage,
  VoiceAnnouncement,
  VoiceAttachment,
  VoiceFile,
  VoiceLaunch,
  VoiceMessage,
  VoicePerson,
  VoiceRecording,
  VoiceReply,
  VoiceState,
  VoiceSummary,
} from './types.ts'

const FILE_RULE = fileRule({ maxMb: FILE_MAX_MB })
/* What one person may upload in a day and not send: several messages of the largest kind, sent again after failures. */
const UNSENT = { files: 150, maxMb: 2_000 }

export interface Voice<Db extends VoiceDatabase = VoiceDatabase> {
  /** All the menu needs, for a project's first read: `voice.summary(event.context.user, event.context.session)`. */
  summary: (user: SessionUser, session: { impersonatedBy: string | null }) => Promise<VoiceSummary>
  /** A person is deleted: their messages with the replies and files, and their marks. In the caller's transaction when given. */
  forget: (personId: string, tx?: TransactionOf<Db>) => Promise<void>
  /** Two logins are one person: everything of `fromPerson` becomes `toPerson`'s. In the caller's transaction when given. */
  move: (fromPerson: string, toPerson: string, tx?: TransactionOf<Db>) => Promise<void>
  /** The module's: the handler of each route. */
  routes: Record<RouteName, EventHandler>
  /** The module's: one pass of the tick, and the tick itself, once a minute; `start` returns the way to stop it. */
  tick: (stopped?: AbortSignal) => Promise<void>
  start: () => () => Promise<void>
  /** The module's: what `stack.realtime` tells the tabs of. */
  live: LivePart
}

/**
 * `server/voice.ts`:
 *
 *     export default defineVoice({ db, team: 'Команда портала', people, answers: answerPeople, storage, tell })
 */
export function defineVoice<Db extends VoiceDatabase>(given: VoiceOptions<Db>): Voice<Db> {
  let isTold = false
  const options: VoiceOptions<Db> = {
    ...given,
    /* Told twice, a tab would read twice. */
    changed: (personIds) => (isTold ? undefined : given.changed?.(personIds)),
  }
  const { db, team, answers, audiences, storage, live } = options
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
    const count = sql<number>`count(*)::int`
    return quiet(async () => {
      const [entries, [mark], [unread], waiting, open] = await Promise.all([
        newsFor(user, audiences),
        db.select({ version: seen.version }).from(seen).where(eq(seen.person, person)),
        db
          .select({ count })
          .from(replies)
          .innerJoin(messages, eq(messages.id, replies.messageId))
          .where(and(eq(messages.person, person), eq(replies.isTeam, true), isNull(replies.readAt))),
        allows(answers, user) ? db.select({ count }).from(messages).where(eq(messages.state, 'open')) : undefined,
        openLaunch(db, person),
      ])
      const announcement = windowOf(entries, open)
      return {
        ...summaryNews(entries),
        seen: mark?.version ?? null,
        unread: unread!.count,
        ...(waiting && { waiting: waiting[0]!.count }),
        hasFiles: storage?.isConfigured() ?? false,
        ...(announcement && { announcement }),
        team,
        person,
        ...(isTold && { isTold }),
        ...(live && { live }),
        isVisit: typeof session.impersonatedBy === 'string',
      }
    })
  }

  const collect = () => (uploads && storage.isConfigured() ? uploads.collect() : Promise.resolve())
  const pass = (stopped?: AbortSignal) => tick(options, uploads && collect, stopped)

  return {
    summary,
    forget: (personId, tx) =>
      quiet(() => (tx ? forgetPerson(tx, personId) : db.transaction((own) => forgetPerson(own, personId)))),
    move: (fromPerson, toPerson, tx) =>
      quiet(() =>
        tx ? movePerson(tx, fromPerson, toPerson) : db.transaction((own) => movePerson(own, fromPerson, toPerson)),
      ),
    routes: createRoutes({ options, uploads, summary }),
    tick: pass,
    start: () => everyMinute(pass),
    live: {
      tables,
      db,
      circlesOf: ({ user }) => (allows(answers, user) ? [TEAM] : []),
      taken: () => {
        isTold = true
      },
    },
  }
}
