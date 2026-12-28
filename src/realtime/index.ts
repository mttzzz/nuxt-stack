/* LIVE MESSAGES, the portal's server: `server/realtime.ts` of a project names its circles and says what goes to them, the module registers
   the routes (`./setup.ts`). Loads in `bun test`, and asks nothing until it is asked. */

import type { EventHandler } from 'nitro/h3'

import type { SessionUser } from '../access/index.ts'
import type { RequestSession } from '../access/server/index.ts'
import { withDeadline } from '../server/deadline.ts'
import { type Changes, type ChangesDatabase, createChanges, type OnRows } from './changes/index.ts'
import type { Tables } from './changes/tables.ts'
import { gateFromEnv } from './gate-client.ts'
import type { LivePart } from './part.ts'
import { type Circle, type Frame, isCircle } from './protocol.ts'
import type { RouteName } from './route-table.ts'
import { createRoutes } from './routes.ts'
import { createSender, logger, WAIT_MS } from './send.ts'
import { everyDelivery, startStats } from './stats.ts'
import type { Changed, RealtimePositions } from './types.ts'

export type { Circle } from './protocol.ts'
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
      tables: Tables & { readonly [Topic in keyof Topics]?: never }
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
  /** Where the person's circles stand: asked before the data of the first read are, and sent with them. Empty when the gate is silent. */
  positions: (visitor: Visitor) => Promise<RealtimePositions>
  /** Sessions have ended or rights have changed: every connection of the person is closed and comes back with a new pass, if there is one. */
  end: (person: OneOrMany<string>) => Promise<void>
  /** Has the person a tab open: a notice goes elsewhere only if not. `undefined`: it cannot be known now. */
  isPresent: (person: string) => Promise<boolean | undefined>
  /** The person's connections go from circle to circle without a break. */
  move: (person: string, circles: { join?: readonly Circle[]; leave?: readonly Circle[] }) => Promise<void>
  /**
   * Rows of a watched table have changed, whoever changed them: on every pod, for what it keeps in its memory. Without ids: any row may
   * have.
   */
  onRows: (table: string, run: OnRows) => void
  /** Everything told so far has left, or is said in the log to be lost. A step of the graceful shutdown before the pools. */
  idle: () => Promise<void>
  /** The module's: checks the settings and starts reading the changes of tables with the server, those of the package's own parts too. */
  start: (parts?: readonly LivePart[]) => void
  /** The module's: no more changes are read; waits for the reading under way. */
  stop: () => Promise<void>
  /** The module's: the handler of each route. */
  routes: Record<RouteName, EventHandler>
}

/**
 * `server/realtime.ts`:
 *
 *     export default defineRealtime<Topics, 'settings'>({
 *       circles: async ({ user }) => (await groupsOf(user.id)).map((id) => `group/${id}` as const),
 *       items: { claim: (user, id) => maySeeClaim(user, id) },
 *       toAll: { settings: 'the menu of everybody depends on it' },
 *     })
 */
export function defineRealtime<Topics extends object, ToAll extends MarkOf<Topics> = never>(
  options: RealtimeOptions<Topics, ToAll>,
): Realtime<Topics, ToAll> {
  const { circles, items = {}, toAll = {}, tables, db } = options
  const sender = createSender()
  const waiting: Parameters<Changes['onRows']>[] = []
  let parts: readonly LivePart[] = []
  let changes: Changes | undefined
  let stopStats: (() => Promise<void>) | undefined
  let forget: (() => void) | undefined

  const circlesOf: CirclesOf = async (visitor) => [
    ...new Set<Circle>([
      'all',
      `user/${visitor.user.id}`,
      `session/${visitor.session.id}`,
      ...parts.flatMap((part) => part.circlesOf?.(visitor) ?? []),
      ...((await circles?.(visitor)) ?? []),
    ]),
  ]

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
      const isAllowed = (circle: unknown): circle is Circle =>
        isCircle(circle) && (circle !== 'all' || Object.hasOwn(toAll, topic))
      const asked = [to].flat()
      const taken = asked.filter(isAllowed)
      if (taken.length < asked.length) {
        logger.error(`${topic}: такого круга нет, или тема не названа в toAll`, {
          circles: asked.filter((circle) => !isAllowed(circle)),
        })
      }
      if (taken.length > 0) await sender.send(taken, frame, key)
    },

    async positions(visitor) {
      const gate = gateFromEnv()
      if (!gate || sender.isSilent()) return {}
      try {
        const asked = sender.call(gate, 'positions', { circles: await circlesOf(visitor) })
        const reply = await withDeadline(asked, WAIT_MS)
        return typeof reply === 'object' && reply.is === 'done' ? reply.answer.positions : {}
      } catch (error) {
        /* The page is read whatever becomes of its live part. */
        logger.error('круги человека не прочитаны', error)
        return {}
      }
    },

    async isPresent(person) {
      const gate = gateFromEnv()
      const reply = gate && (await sender.call(gate, 'present', { user: person }))
      return reply?.is === 'done' ? reply.answer.isPresent : undefined
    },

    end: (person) => sender.end([person].flat()),
    move: (person, { join = [], leave = [] }) => sender.move(person, join, leave),
    idle: () => sender.idle(),

    onRows(table, run) {
      /* A name with a mistake in it would never be heard of. */
      if (typeof tables?.[table] !== 'object')
        throw new Error(`[nuxt-stack] onRows: таблица ${table} не под наблюдением`)
      if (changes) changes.onRows(table, run)
      else waiting.push([table, run])
    },

    start(own = []) {
      const gate = gateFromEnv()
      const isTold = gate !== undefined
      if (isTold) stopStats = startStats(gate)
      else logger.info('живых сообщений нет: не задан REALTIME_GATE_URL')
      parts = own
      const all: Tables = Object.assign({}, tables, ...parts.map((part) => part.tables))
      const on = db ?? parts[0]?.db
      if (!on) return
      const reader = (changes = createChanges({
        tables: all,
        db: on,
        publish: (messages, ages) => sender.deliver(messages, ages),
      }))
      for (const [table, run] of waiting) changes.onRows(table, run)
      /* Without a gate too: the log of changes is cleaned, and the memory of the pod hears of them. */
      changes.start()
      if (!isTold) return
      forget = everyDelivery(() => reader.measure())
      void take(reader)
    },

    async stop() {
      await changes?.stop()
      forget?.()
      await stopStats?.()
    },

    routes: createRoutes(items, circlesOf, sender),
  }
}
