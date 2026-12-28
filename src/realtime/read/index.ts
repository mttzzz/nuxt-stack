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
import { type ChangesDatabase, HERE, rowOf } from '../changes/reader.ts'
import { merged, stateOf, type State } from '../difference.ts'
import { countRun, metered } from '../meter.ts'
import { gapOf, gapOfPushes, isDear, keyOf, notePrice, noteReader, readersOf, timingOf } from '../pace.ts'
import {
  CHANNEL_HEADER,
  type Circle,
  isCircle,
  JOIN_HEADER,
  JOIN_SECONDS,
  REREAD_HEADER,
  STAY_SECONDS,
} from '../protocol.ts'
import { givePlaceBack, slotsOf } from '../slots.ts'
import { observe } from '../stats.ts'
import { breathe } from './breath.ts'
import { createLine, RUN_MS } from './line.ts'
import { channelFor, hasPushed, noteRun, passFor, type PushedQuery } from './push.ts'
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
   * session alone, or it would be a statement for each person. Asked at every read, so it may refuse too, by the `query`; with `pushedOn` the
   * circle alone decides who hears the rows, and there is no `query` here.
   */
  scope?: (visitor: { user: SessionUser; session: RequestSession; query: Query }) => Scope
} & (
  | {
      /** Knows the scope and not the person: it may depend on nothing that the others do not share. */
      read: (context: Reading<Db, Query> & { scope: Scope }) => Promise<Shared>
      readMany?: undefined
      pushedOn?: undefined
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
      pushedOn?: undefined
      own?: undefined
    }
  | {
      read: (context: Reading<Db, Query> & { scope: Scope }) => Promise<Shared>
      readMany?: undefined
      /**
       * For a page that many look at with the same rows: after a change the pod itself sends the difference, nobody reads. The tables `read`
       * asks, by their names in `defineTables`.
       */
      pushedOn: readonly [string, ...string[]]
      own?: undefined
    }
)

/* Without parameters: the driver asks the types of those first, one more wait for the network. */
const HEAD = sql.raw(
  ['statement_timeout', 'idle_in_transaction_session_timeout']
    .map((name) => `set_config('${name}', '${String(RUN_MS)}', true)`)
    .join(', '),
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
  /** For the metrics: the address as it is declared, and since when it waits; a push waits for nobody. */
  route: string
  since?: number | undefined
}

const sessionsLine = createLine<Headers, Map<Headers, SessionState>>({
  async run(headers) {
    const states = await metered(() => readSessionsTogether(headers), countRun('sessions'))
    return new Map(headers.map((one, index) => [one, states[index]!]))
  },
  /* Marks have caused these too. Nobody waits here who holds a place himself, and no run waits for a session: no circle. */
  slotsOf: () => slotsOf(false),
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

/* A right refused by the parameters would be refused to the reads and not to the channel. */
const visitorOfPushed = (user: SessionUser, session: RequestSession) => ({
  user,
  session,
  get query(): never {
    throw new Error('[nuxt-stack] pushedOn: строки слышит весь круг, поэтому scope не смотрит на параметры запроса')
  },
})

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
  /** `at`: the snapshot. */
  type Run = { answerOf: AnswerOf; at: string }
  const { db, access, query: parser, scope: scopeOf } = options

  /** One snapshot for all the statements of a run: written between two of them, a row would be in the count and not on the page. */
  async function run(items: readonly Item[], key: string): Promise<Run> {
    const { scope, query } = items[0]!
    const pathname = key.slice(key.indexOf(' ') + 1, key.indexOf('?'))
    try {
      return await db.transaction(
        async (transaction) => {
          const startedAt = performance.now()
          /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- this is what `transaction` of this very instance gives */
          const tx = transaction as unknown as TransactionOf<Db>
          /* Sent together with the first statement of the project: every wait for an answer holds the connection. */
          const [here, answerOf] = await Promise.all([
            rowOf<{ at: string }>(transaction.execute(sql`select ${HERE} as at, ${HEAD}`)),
            answersOf(items, { scope, query, db: tx }),
          ])
          notePrice(key, performance.now() - startedAt)
          return { answerOf, at: here!.at }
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
  const personal = createLine<Item, Run>({ run, max })
  const crowd = createLine<Item, Run>({
    async run(items, key) {
      const now = performance.now()
      for (const { since } of items) if (since !== undefined) observe('line_wait', (now - since) / 1000, 'run')
      const note = noteRun(key)
      try {
        const ran = await metered(() => run(items, key), countRun(items[0]!.route))
        if (options.pushedOn) note({ state: ran.answerOf(items[0]!).state, at: ran.at })
        return ran
      } catch (error) {
        note()
        throw error
      }
    },
    max,
    /* The next hundred is another one. */
    gapOf: options.readMany ? undefined : (key) => (hasPushed(key) ? gapOfPushes(key) : gapOf(key)),
    gatherOf: (key) => (readersOf(key) === 1 ? 0 : GATHER_MS),
    slotsOf: (key) => slotsOf(isDear(key)),
  })

  async function letIn(event: H3Event, query: Query): Promise<Item> {
    const { user, session } = (await (access === 'signed-in' ? authenticate(event) : protect(event, access))).context
    const visitor = options.pushedOn ? visitorOfPushed(user, session) : { user, session, query }
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the default of the type */
    const scope = scopeOf ? scopeOf(visitor) : (`user/${user.id}` as Scope)
    if (!isCircle(scope))
      throw new Error(`[nuxt-stack] ${event.url.pathname}: scope ответил не кругом: ${String(scope)}`)
    return { user, scope, query, route: event.context.matchedRoute?.route ?? 'other', since: performance.now() }
  }
  const keyFor = ({ scope }: Item, event: H3Event): string => `${options.readMany ? 'each' : scope} ${keyOf(event.url)}`

  /* Who asks is found out before the run, for the scope, and again after it: a read may wait for seconds, and a right may be gone by then. */
  async function answerCrowd(
    event: H3Event,
    query: Query,
  ): Promise<ReturnType<AnswerOf> & { key: string; asked: Item }> {
    for (let left = TRIES; left > 0; left -= 1) {
      /* oxlint-disable no-await-in-loop -- one after another on purpose */
      await renewSession(event)
      const asked = await letIn(event, query)
      const key = keyFor(asked, event)
      const { answerOf } = await crowd(key, asked)
      await renewSession(event)
      await breathe()
      const allowed = await letIn(event, query)
      /* oxlint-enable no-await-in-loop */
      if (allowed.scope === asked.scope) return { ...answerOf(allowed), key, asked: allowed }
    }
    throw createAppError({ statusCode: 503, message: 'Права меняются прямо сейчас, попробуйте ещё раз' })
  }

  async function answerPerson(
    event: H3Event,
    query: Query,
  ): Promise<ReturnType<AnswerOf> & { key: string; asked: Item }> {
    const asked = await letIn(event, query)
    const key = keyFor(asked, event)
    const { answerOf } = await personal(key, asked)
    return { ...answerOf(asked), key, asked }
  }

  const pushedOf = (event: H3Event, asked: Item, tables: readonly string[]): PushedQuery => {
    const key = keyFor(asked, event)
    return { key, scope: asked.scope, tables, run: () => crowd(key, { ...asked, since: undefined }) }
  }

  /** A pass for the channel, to join it or to stay: whoever would be let in to the answer gets one. The query does not run for it. */
  async function answerPass(event: H3Event, query: Query, item: string, tables: readonly string[]): Promise<Response> {
    await renewSession(event)
    const asked = await letIn(event, query)
    const seconds = { seconds: STAY_SECONDS, joinSeconds: JOIN_SECONDS }
    const pass = await passFor(asked.user.id, item, pushedOf(event, asked, tables), seconds)
    return new Response(null, { status: 204, headers: pass === undefined ? {} : { [JOIN_HEADER]: pass } })
  }

  return defineHandler((event) =>
    refuseUnstorable(event, async () => {
      givePlaceBack(event)
      const query = parsed(event, parser)
      const { pushedOn } = options
      const wanted = event.req.headers.get(JOIN_HEADER)
      if (pushedOn && wanted !== null) {
        /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- no answer but a pass, and only `client/index.ts` asks so */
        return (await answerPass(event, query, wanted, pushedOn)) as unknown as Shared & Own
      }
      const { key, asked, answer, state } = await (event.req.headers.has(REREAD_HEADER) ? answerCrowd : answerPerson)(
        event,
        query,
      )
      noteReader(key, event.context.user!.id)
      event.res.headers.append('server-timing', timingOf(key, true))
      if (state === undefined) return answer
      const channel = pushedOn && channelFor(pushedOf(event, asked, pushedOn), state)
      if (channel !== undefined) {
        event.res.headers.set(CHANNEL_HEADER, `${channel} ${pushedOn!.join()}`)
        event.res.headers.append('server-timing', `push;dur=${gapOfPushes(key).toFixed(0)}`)
      }
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the text of the same answer, or what leads to it */
      return answerFrom(event, state) as unknown as Shared & Own
    }),
  )
}
