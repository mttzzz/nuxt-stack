/* ONE RUN FOR ALL WHO WAIT. A change that a thousand tabs hear of is a thousand equal reads: they wait for one run of the query together,
   with one statement for their sessions and one for what is personal in the answers. `./line.ts` says why the answer is never old. */

import { sql } from 'drizzle-orm'
import {
  defineHandler,
  type EventHandlerRequest,
  type EventHandlerWithFetch,
  getQuery,
  getRouterParams,
  type H3Event,
} from 'nitro/h3'

import type { Ability, SessionUser } from '../../access/index.ts'
import { authenticate, protect, refuseUnstorable } from '../../access/server/index.ts'
import {
  assignSession,
  canReadTogether,
  readSessionsTogether,
  type RequestSession,
  rereadSession,
  type SessionState,
} from '../../access/server/session.ts'
import { badRequestAppError, createAppError } from '../../errors/server.ts'
import { hasSqlState } from '../../postgres/sql-state.ts'
import { answerFrom } from '../answer.ts'
import type { ChangesDatabase } from '../changes/reader.ts'
import { merged, stateOf, type State } from '../difference.ts'
import { countRun, metered } from '../meter.ts'
import { gapOf, isDear, keyOf, notePrice, noteReader, readersOf, timingOf } from '../pace.ts'
import { type Circle, isCircle, REREAD_HEADER } from '../protocol.ts'
import { givePlaceBack, slotsOf } from '../slots.ts'
import { observe } from '../stats.ts'
import { createLine, RUN_MS } from './line.ts'
import type { TransactionOf } from './transaction.ts'

export type { TransactionOf } from './transaction.ts'

/** Parses the parameters of the address, those of the path among them: a schema of zod, or what `listRead` gives. */
export interface QueryParser<Query> {
  parse: (raw: Readonly<Record<string, unknown>>) => Query
}

interface Reading<Db, Query> {
  query: Query
  /** One snapshot, read only. */
  db: TransactionOf<Db>
}

export type LiveReadOptions<Db, Query, Scope extends Circle, Shared extends object, Own extends object> = {
  /** The project's drizzle instance. */
  db: Db
  /** Who may read at all, as in `defineProtectedEventHandler`. */
  access: Ability | 'signed-in'
  /** Without it the endpoint has no parameters. */
  query?: QueryParser<Query>
  /**
   * Whose answer it is: all who have the same one share a run. The circle that may see the rows; by default the person's own. Known from the
   * session alone, or it would be a statement for each person. Asked at every read, so it may refuse too, by the `query`.
   */
  scope?: (visitor: { user: SessionUser; session: RequestSession; query: Query }) => Scope
} & (
  | {
      /** Knows the scope and not the person: it may depend on nothing that the others do not share. */
      read: (context: Reading<Db, Query> & { scope: Scope }) => Promise<Shared>
      readMany?: undefined
      /**
       * The personal part, fields of their own beside the shared ones: one statement for all `people`, then a function that gives each of
       * them his.
       */
      own?: (
        context: Reading<Db, Query> & { people: readonly SessionUser[]; shared: Shared },
      ) => Promise<(user: SessionUser) => Own>
    }
  | {
      /** For lists of one's own: a bulk write changes a thousand of them at once, and this reads up to a hundred with one statement. */
      readMany: (context: Reading<Db, Query> & { scopes: readonly Scope[] }) => Promise<ReadonlyMap<Scope, Shared>>
      read?: undefined
      own?: undefined
    }
)

const SCOPES_MAX = 100
/* The first of a crowd waits for the others; alone, for nobody. */
const GATHER_MS = 10
/* For a person whose rights change while they are read. */
const TRIES = 3
const READ_ONLY = '25006'

/** The name in a circle: of `user/17` it is `17`. */
export const nameIn = (circle: Circle): string => circle.slice(circle.indexOf('/') + 1)

interface Waiting<Query, Scope> {
  user: SessionUser
  scope: Scope
  query: Query
  /** For the metrics: the address as it is declared, and since when it waits. */
  route: string
  since: number
}

const sessionsLine = createLine<Headers, Map<Headers, SessionState>>({
  async run(headers) {
    const states = await metered(() => readSessionsTogether(headers), countRun('sessions'))
    return new Map(headers.map((one, index) => [one, states[index]!]))
  },
})

/* The session as it is at this moment, for a read that a mark has caused. A portal that cannot read them together reads one by one, among the
   other reads of marks: dearer, but a click still passes them. */
async function renewSession(event: H3Event): Promise<void> {
  const { headers } = event.req
  if (canReadTogether()) {
    assignSession(event, (await sessionsLine('', headers)).get(headers)!)
    return
  }
  const slots = slotsOf(false)
  await slots.take()
  try {
    await metered(() => rereadSession(event), countRun('sessions'))
  } finally {
    slots.release()
  }
}

function parsed<Query>(event: H3Event, parser: QueryParser<Query> | undefined): Query {
  const raw = { ...getQuery(event), ...getRouterParams(event, { decode: true }) }
  try {
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- without a parser the type has no fields */
    return parser === undefined ? ({} as Query) : parser.parse(raw)
  } catch (error) {
    if (!(error instanceof Error) || !('issues' in error)) throw error
    throw badRequestAppError('Некорректные параметры запроса', { details: { issues: error.issues } })
  }
}

/**
 * An endpoint whose readers share a run. The answer is the shared part with the personal fields beside it.
 *
 *     export default defineLiveRead({
 *       db,
 *       access: viewClaims,
 *       query: z.object({ page: z.coerce.number().default(0) }),
 *       scope: ({ user }) => `group/office-${user.office}` as const,
 *       read: ({ db, scope, query }) => claimsOf(db, nameIn(scope), query.page),
 *     })
 */
export function defineLiveRead<
  Db extends ChangesDatabase,
  Shared extends object,
  Query = object,
  Scope extends Circle = `user/${string}`,
  Own extends object = object,
>(
  options: LiveReadOptions<Db, Query, Scope, Shared, Own>,
): EventHandlerWithFetch<EventHandlerRequest, Promise<Shared & Own>> {
  type Item = Waiting<Query, Scope>
  /** The state of the shared part is made once a run, however many get it. */
  type AnswerOf = (item: Item) => { answer: Shared & Own; state: State | undefined }
  const { db, access, query: parser } = options

  /** One snapshot for all the statements of a run: written between two of them, a row would be in the count and not on the page. */
  async function run(items: readonly Item[], key: string): Promise<AnswerOf> {
    const { scope, query } = items[0]!
    const pathname = key.slice(key.indexOf(' ') + 1, key.indexOf('?'))
    try {
      return await db.transaction(
        async (transaction) => {
          const startedAt = performance.now()
          /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- this is what `transaction` of this very instance gives */
          const tx = transaction as unknown as TransactionOf<Db>
          await transaction.execute(
            sql`select set_config('statement_timeout', ${String(RUN_MS)}, true), set_config('idle_in_transaction_session_timeout', ${String(RUN_MS)}, true)`,
          )
          const answerOf = await answersOf(items, { scope, query, db: tx })
          notePrice(key, performance.now() - startedAt)
          return answerOf
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      )
    } catch (error) {
      if (!hasSqlState(error, READ_ONLY)) throw error
      throw new Error(`[nuxt-stack] ${pathname}: чтение для всех сразу пишет в базу — вынесите запись из ручки`, {
        cause: error,
      })
    }
  }

  /* oxlint-disable typescript/no-unsafe-type-assertion -- without `own` there is no personal part in the type either */
  async function answersOf(items: readonly Item[], context: Reading<Db, Query> & { scope: Scope }): Promise<AnswerOf> {
    const { query, db: tx } = context
    if (options.readMany) {
      const found = await options.readMany({ scopes: [...new Set(items.map(({ scope }) => scope))], query, db: tx })
      return ({ scope }) => {
        const answer = found.get(scope)
        if (answer === undefined) throw new Error(`[nuxt-stack] readMany не ответил за ${scope}`)
        return { answer: answer as Shared & Own, state: stateOf(answer) }
      }
    }
    const shared = await options.read(context)
    const state = stateOf(shared)
    if (!options.own) return () => ({ answer: shared as Shared & Own, state })
    const people = [...new Map(items.map(({ user }) => [user.id, user])).values()]
    const ownOf = await options.own({ people, shared, query, db: tx })
    return ({ user }) => {
      const own = ownOf(user)
      const answer = { ...shared, ...own }
      const ownState = stateOf(own)
      const isMerged = state?.isObject === true && ownState?.isObject === true
      return { answer, state: isMerged ? merged(state, ownState) : stateOf(answer) }
    }
  }
  /* oxlint-enable typescript/no-unsafe-type-assertion */

  const max = options.readMany ? SCOPES_MAX : Number.POSITIVE_INFINITY
  /* Whoever waits in person never waits for the pace of the crowd, and does not hurry the crowd either. */
  const personal = createLine<Item, AnswerOf>({ run, max })
  const crowd = createLine<Item, AnswerOf>({
    async run(items, key) {
      const now = performance.now()
      for (const { since } of items) observe('line_wait', (now - since) / 1000, 'run')
      return await metered(() => run(items, key), countRun(items[0]!.route))
    },
    max,
    /* The next hundred is another one. */
    gapOf: options.readMany ? undefined : gapOf,
    gatherOf: (key) => (readersOf(key) === 1 ? 0 : GATHER_MS),
    slotsOf: (key) => slotsOf(isDear(key)),
  })

  async function letIn(event: H3Event, query: Query): Promise<Item> {
    const { user, session } = (await (access === 'signed-in' ? authenticate(event) : protect(event, access))).context
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the default of the type */
    const scope = options.scope ? options.scope({ user, session, query }) : (`user/${user.id}` as Scope)
    if (!isCircle(scope))
      throw new Error(`[nuxt-stack] ${event.url.pathname}: scope ответил не кругом: ${String(scope)}`)
    return { user, scope, query, route: event.context.matchedRoute?.route ?? 'other', since: performance.now() }
  }
  const keyFor = ({ scope }: Item, event: H3Event): string => `${options.readMany ? 'each' : scope} ${keyOf(event.url)}`

  /* Who asks is found out before the run, for the scope, and again after it: a read may wait for seconds, and a right may be gone by then. */
  async function answerCrowd(event: H3Event, query: Query): Promise<ReturnType<AnswerOf> & { key: string }> {
    for (let left = TRIES; left > 0; left -= 1) {
      /* oxlint-disable no-await-in-loop -- one after another on purpose */
      await renewSession(event)
      const asked = await letIn(event, query)
      const key = keyFor(asked, event)
      const answerOf = await crowd(key, asked)
      await renewSession(event)
      const allowed = await letIn(event, query)
      /* oxlint-enable no-await-in-loop */
      if (allowed.scope === asked.scope) return { ...answerOf(allowed), key }
    }
    throw createAppError({ statusCode: 503, message: 'Права меняются прямо сейчас, попробуйте ещё раз' })
  }

  async function answerPerson(event: H3Event, query: Query): Promise<ReturnType<AnswerOf> & { key: string }> {
    const asked = await letIn(event, query)
    const key = keyFor(asked, event)
    const answerOf = await personal(key, asked)
    return { ...answerOf(asked), key }
  }

  return defineHandler((event) =>
    refuseUnstorable(event, async () => {
      givePlaceBack(event)
      const query = parsed(event, parser)
      const { key, answer, state } = await (event.req.headers.has(REREAD_HEADER) ? answerCrowd : answerPerson)(
        event,
        query,
      )
      noteReader(key, event.context.user!.id)
      event.res.headers.append('server-timing', timingOf(key, true))
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the text of the same answer, or what leads to it */
      return state === undefined ? answer : (answerFrom(event, state) as unknown as Shared & Own)
    }),
  )
}
