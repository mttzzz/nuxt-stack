/* LIVE MESSAGES, the portal's server: `server/realtime.ts` of a project names its circles and says what goes to them, the module registers
   the routes (`./setup.ts`). Loads in `bun test`, and asks nothing until it is asked. */

import type { EventHandler } from 'nitro/h3'

import type { SessionUser } from '../access/index.ts'
import type { RequestSession } from '../access/server/index.ts'
import { EXPIRED, withDeadline } from '../server/deadline.ts'
import { type Changes, type ChangesDatabase, createChanges, type OnRows } from './changes/index.ts'
import type { Tables } from './changes/tables.ts'
import { gateFromEnv } from './gate-client.ts'
import { outside } from './outside.ts'
import type { LivePart } from './part.ts'
import { CALL_MS, WAIT_MS } from './patience.ts'
import type { Circle, Frame } from './protocol.ts'
import { hear, startPushes, stopPushes } from './read/push.ts'
import type { RouteName } from './route-table.ts'
import { createRoutes } from './routes.ts'
import { createSender, logger } from './send.ts'
import { count, everyDelivery, startStats } from './stats.ts'
import { createStreams, type StreamOptions, type StreamPass, type Streamed } from './stream.ts'
import type { Changed, RealtimePositions } from './types.ts'

export type { Circle, Position } from './protocol.ts'
export type { NotStreamed, StreamOptions, StreamPass, Streamed } from './stream.ts'
export type { Changed, RealtimePositions, Told } from './types.ts'

/** Who has come: `event.context` behind the package's wrappers. */
export interface Visitor {
  user: SessionUser
  session: RequestSession
}

export type CirclesOf = (visitor: Visitor) => Promise<Circle[]>
export type ItemRules = Readonly<Record<string, (user: SessionUser, id: string) => boolean | Promise<boolean>>>

/* Data go to their reader; what everybody hears is a mark, and a lost one may be sent again. */
type MarkOf<Topics> = { [Topic in keyof Topics & string]: Topics[Topic] extends Changed ? Topic : never }[keyof Topics &
  string]

export type RealtimeOptions<Topics extends object, ToAll extends keyof Topics & string = never> = {
  /** The person's circles beside `all`, `user/<id>` and `session/<id>`, by what they may see. Asked at each pass and at `positions`. */
  circles?: (visitor: Visitor) => readonly Circle[] | Promise<readonly Circle[]>
  /** Who may join `item/<kind>/<id>`, a record that is open. */
  items?: ItemRules
} & (
  | { tables?: undefined; db?: undefined }
  | {
      /** Every table of the project, `defineTables`: changed rows tell of themselves. Its names are topics too, so no topic repeats one. */
      tables: Tables & { readonly [Topic in keyof NoInfer<Topics>]?: never }
      /** The project's drizzle instance. */
      db: ChangesDatabase
    }
) &
  ([ToAll] extends [never]
    ? { toAll?: undefined }
    : {
        /** Topics that every tab of the portal hears, and why. */
        toAll: Readonly<Record<ToAll, string>>
      })

type CircleFor<Topic, ToAll> = [Topic] extends [ToAll] ? Circle : Exclude<Circle, 'all'>
type OneOrMany<Item> = Item | readonly Item[]

export interface TellOptions {
  /** Written once within five minutes, whoever repeats it: a job that runs again, two pods with one task. */
  key?: string
}

export interface Realtime<Topics extends object = Record<string, object>, ToAll extends keyof Topics & string = never> {
  /**
   * After the commit, never inside `db.transaction`: the tab reads at once, and would read what was before. Does not throw and holds the
   * caller for 150 ms at most; what the gate has not taken is made up for when it is back.
   */
  tell: <Topic extends keyof Topics & string>(
    to: OneOrMany<CircleFor<Topic, ToAll>>,
    topic: Topic,
    ...rest: object extends Topics[Topic]
      ? [data?: Topics[Topic], options?: TellOptions]
      : [data: Topics[Topic], options?: TellOptions]
  ) => Promise<void>
  /**
   * A frame of an answer that is being written, up to 256 KB, to the tabs that have joined the stream `id`. Any data are a frame, empty ones
   * too. One at a time: the next when this one has its answer. Nothing is owed: a frame that is lost is not said again.
   */
  stream: (id: string, data: object, options?: StreamOptions) => Promise<Streamed>
  /** A pass for one stream, for about ten minutes, asked for again by the tab: the caller has looked whether the person may hear it. */
  streamPass: (person: string, id: string) => Promise<StreamPass>
  /** Where the person's circles stand: asked before the data of the first read are, and sent with them. Empty when the gate is silent. */
  positions: (visitor: Visitor) => Promise<RealtimePositions>
  /** Sessions have ended or rights have changed: every connection of the person is closed and comes back with a new pass, if there is one. */
  end: (person: OneOrMany<string>) => Promise<void>
  /** Has the person a tab open: a notice goes elsewhere only if not. `undefined`: it cannot be known now, said at once while the gate is
   *  silent. */
  isPresent: (person: string) => Promise<boolean | undefined>
  /** The person's connections go from circle to circle without a break. */
  move: (person: string, circles: { join?: readonly Circle[]; leave?: readonly Circle[] }) => Promise<void>
  /**
   * Rows of a watched table have changed, whoever changed them: on every pod, for what it keeps in its memory. Without ids: any row may
   * have.
   */
  onRows: (table: string, run: OnRows) => void
  /**
   * What `onRows` keeps on this pod is not older than this call: before an answer that is made of it. Costs a small query, shared by all who
   * wait; nothing in a portal without `onRows`. The module calls it before every read that a message has caused.
   */
  caughtUp: () => Promise<void>
  /** Everything told so far has left, or is said in the log to be lost. A step of the graceful shutdown before the pools. */
  idle: () => Promise<void>
  /** The module's: checks the settings and starts reading the changes of tables with the server, those of the package's own parts too. */
  start: (parts?: readonly LivePart[]) => void
  /** The module's: no more changes are read; waits for the reading under way. */
  stop: () => Promise<void>
  /** The module's: the handler of each route. */
  routes: Record<RouteName, EventHandler>
}

/* The database answers this in a millisecond. One that takes longer is ill, and the reads behind it are slow too. */
const CAUGHT_UP_MS = 1_000

/**
 * `server/realtime.ts`:
 *
 *     export default defineRealtime<Topics, 'settings'>({
 *       circles: async ({ user }) => (await groupsOf(user.id)).map((id) => `group/${id}` as const),
 *       items: { claim: (user, id) => maySeeClaim(user, id) },
 *       toAll: { settings: 'the menu of everybody depends on it' },
 *     })
 */
export function defineRealtime<Topics extends object = object, ToAll extends MarkOf<Topics> = never>(
  options: RealtimeOptions<Topics, ToAll>,
): Realtime<Topics, ToAll> {
  const { circles, items = {}, toAll = {}, tables, db } = options
  const sender = createSender()
  const heard: Parameters<Changes['onRows']>[] = []
  let parts: readonly LivePart[] = []
  let changes: Changes | undefined
  let stopStats: (() => Promise<void>) | undefined
  let stopMeasuring: (() => void) | undefined

  /* The pass of a person is given without a circle that is none. */
  const joinable = (asked: readonly Circle[], where: string): Circle[] =>
    sender.circlesOf(
      asked,
      `${where}: такого круга нет, или это «item/…», куда входит сама вкладка; остальные круги в силе`,
      (circle) => !circle.startsWith('item/'),
    )

  const circlesOf: CirclesOf = async (visitor) => {
    const own = [...parts.flatMap((part) => part.circlesOf?.(visitor) ?? []), ...((await circles?.(visitor)) ?? [])]
    return [
      ...new Set<Circle>([
        'all',
        `user/${visitor.user.id}`,
        `session/${visitor.session.id}`,
        ...joinable(own, 'circles'),
      ]),
    ]
  }

  /* What cannot be proven fresh is dropped: a read that finds nothing in the memory asks the database. */
  function forget(): void {
    for (const [table, run] of heard) {
      try {
        run(undefined)
      } catch (error) {
        logger.error(`onRows: ${table}`, error)
      }
    }
  }

  /* A part whose changes nobody would tell goes on as in a portal without live messages. */
  async function take(reader: Changes): Promise<void> {
    try {
      const missing = new Set(await reader.missing())
      if (missing.size > 0) {
        logger.error('об изменениях этих таблиц никто не услышит: в миграторе нужен шаг realtimeSchema', {
          tables: [...missing],
        })
      }
      for (const part of parts) if (!Object.keys(part.tables).some((name) => missing.has(name))) part.taken()
    } catch (error) {
      logger.error('триггеры таблиц не проверены', { error: error instanceof Error ? error.name : typeof error })
    }
  }

  return {
    async tell(to, topic, ...[data, { key } = {}]) {
      const frame: Extract<Frame, { d?: unknown }> = {
        t: topic,
        ...(data && { d: data }),
        /* A tab may be in two of the circles. */
        ...(Array.isArray(to) && to.length > 1 && { i: Math.random().toString(36).slice(2, 10) }),
      }
      /* Checked with a gate or without: a test of the project finds the defect. */
      const taken = sender.circlesOf(
        [to].flat(),
        `${topic}: такого круга нет, или тема не названа в toAll`,
        (circle) => circle !== 'all' || Object.hasOwn(toAll, topic),
      )
      if (taken.length > 0) await sender.send(taken, frame, key)
    },

    ...createStreams(sender),

    async positions(visitor) {
      if (!sender.isHeard()) return {}
      try {
        const answer = await withDeadline(sender.ask('positions', { circles: await circlesOf(visitor) }), WAIT_MS)
        return typeof answer === 'object' ? answer.positions : {}
      } catch (error) {
        /* The page is read whatever becomes of its live part. */
        logger.error('круги человека не прочитаны', error)
        return {}
      }
    },

    isPresent: async (person) => (await sender.ask('present', { user: person }))?.isPresent,

    end: (person) => sender.end([person].flat()),
    move: (person, { join = [], leave = [] }) =>
      sender.move(person, joinable(join, 'move'), sender.circlesOf(leave, 'move: такого круга нет')),
    idle: () => sender.idle(),

    onRows(table, run) {
      /* A name with a mistake in it would never be heard of. */
      if (typeof tables?.[table] !== 'object')
        throw new Error(`[nuxt-stack] onRows: таблица ${table} не под наблюдением`)
      heard.push([table, run])
      changes?.onRows(table, run)
    },

    async caughtUp() {
      if (!changes || heard.length === 0) return
      /* The failure itself is told by the reader. */
      const isFresh = await withDeadline(changes.caughtUp(), CAUGHT_UP_MS).then(
        (answer) => answer !== EXPIRED,
        () => false,
      )
      if (isFresh) return
      count('memory_drops', 1)
      outside(forget)
    },

    start(own = []) {
      const gate = gateFromEnv()
      if (gate) stopStats = startStats(gate)
      else logger.info('живых сообщений нет: не задан REALTIME_GATE_URL')
      parts = own
      const all: Tables = Object.assign({}, tables, ...parts.map((part) => part.tables))
      const on = db ?? parts[0]?.db
      if (!on) return
      const reader = (changes = createChanges({
        tables: all,
        db: on,
        publish: gate ? (messages, ms, ages) => sender.deliver(messages, ms, ages) : undefined,
      }))
      for (const [table, run] of heard) changes.onRows(table, run)
      /* Without a gate too: the log of changes is cleaned, and the memory of the pod hears of them. */
      changes.start()
      if (!gate) return
      stopMeasuring = everyDelivery(() => reader.measure())
      void take(reader)
      changes.onTold(hear)
      startPushes({
        isWatched: (table) => typeof all[table] === 'object',
        /* Later than that the tabs have read. */
        deliver: (messages) => sender.deliver(messages, CALL_MS),
        call: (name, body) => sender.call(gate, name, body),
      })
    },

    async stop() {
      await stopPushes()
      await changes?.stop()
      stopMeasuring?.()
      await stopStats?.()
    },

    routes: createRoutes(items, circlesOf, sender),
  }
}
