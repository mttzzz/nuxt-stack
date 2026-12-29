/* THE DIFFERENCE SENT BY THE SERVER, for queries that many look at with the same rows. Every pod pushes to the tabs that have joined through
   it: it has answered them, so it knows the query and the state they have, and it hears of every change by itself. There is no leader and
   nothing is written down. What it pushes is every run of the query for the marks, whoever has asked for it: so a tab that reads gets the very
   state that the next difference begins with. Marks stay the truth: a tab that has heard of a change and gets no push for it reads (`../client/pushes.ts`), so
   whatever goes wrong here costs a read. */

import { createLogger } from '../../sentry/runtime/logger.ts'
import type { ChangesMessage } from '../changes/merge.ts'
import { differenceOf, type Print, printOf, type State } from '../difference.ts'
import type { Reply } from '../gate-client.ts'
import { outside } from '../outside.ts'
import { isDear, readersOf } from '../pace.ts'
import {
  type Circle,
  CIRCLES_MAX,
  type GateCalls,
  isCircle,
  MESSAGE_BYTES_MAX,
  PUSH,
  type Push,
  QUERIES,
} from '../protocol.ts'

/* Fewer readers in a pod cost by themselves hardly more than the push. */
const START_READERS = 10
const STOP_WATCHERS = 5
const COUNT_MS = 5_000
/* The first tabs have not joined yet. */
const YOUNG_MS = 10_000

export interface Ran {
  state: State | undefined
  /** The snapshot, see `../place.ts`. */
  at: string
}

export interface PushedQuery {
  key: string
  scope: Circle
  tables: readonly string[]
  /** Asks for a run that starts after the call; `noteRun` hears of it. */
  run: () => Promise<unknown>
}

export interface PushFeed {
  /** The tables that tell of their changes. */
  isWatched: (table: string) => boolean
  deliver: (messages: ChangesMessage[]) => Promise<unknown>
  call: <Call extends keyof GateCalls>(name: Call, body: GateCalls[Call]['body']) => Promise<Reply<Call>>
}

interface Watched extends PushedQuery {
  item: string
  last: Print
  bornAt: number
  /** A change has been heard of since the start of the last run: the tabs wait for a word, even that nothing has changed. */
  isAwaited: boolean
  /** The last run had something to say. */
  isTold: boolean
  /** Counted too few of them the last time already. */
  isLeft: boolean
}

const logger = createLogger('realtime')

const POD = crypto.randomUUID().slice(0, 8)
const watched = new Map<string, Watched>()
const wrong = new Set<string>()
let feed: PushFeed | undefined
let counting: ReturnType<typeof setInterval> | undefined

const hashOf = (key: string): string => Bun.hash(key).toString(36)
const circleOf = (item: string): Circle => `item/${item}`

/** Of any pod: is this the channel of the query, under its circle? */
const isChannelOf = (item: string, { key, scope }: PushedQuery): boolean => {
  const prefix = `${QUERIES}/${scope}/`
  return (
    item.startsWith(prefix) && /^[\da-f]{8}-(?<hash>.+)$/u.exec(item.slice(prefix.length))?.groups?.hash === hashOf(key)
  )
}

async function tell({ item }: Watched, push: Push): Promise<void> {
  try {
    await feed?.deliver([{ to: [circleOf(item)], frame: { t: PUSH, d: push } }])
  } catch {
    /* The gate is silent: the marks do not come either, and what is owed for them has every tab read. */
  }
}

function forget(query: Watched): Promise<void> {
  watched.delete(query.key)
  if (watched.size === 0) {
    clearInterval(counting)
    counting = undefined
  }
  return tell(query, { isOver: true })
}

/** The channel of the query, if it is worth one. `state`: what has just been answered. */
export function channelFor(query: PushedQuery, state: State): string | undefined {
  const known = watched.get(query.key)
  if (known) return known.item
  if (!feed || readersOf(query.key) < START_READERS || isDear(query.key)) return undefined
  const unknown = query.tables.filter((table) => !feed!.isWatched(table))
  if (unknown.length > 0) {
    if (!wrong.has(unknown.join()))
      logger.error('pushedOn: об изменениях этих таблиц никто не говорит', { tables: unknown })
    wrong.add(unknown.join())
    return undefined
  }
  const item = `${QUERIES}/${query.scope}/${POD}-${hashOf(query.key)}`
  if (!isCircle(circleOf(item))) return undefined
  watched.set(query.key, {
    ...query,
    item,
    last: printOf(state),
    bornAt: performance.now(),
    isAwaited: false,
    isTold: false,
    isLeft: false,
  })
  counting ??= outside(() => setInterval(() => void count(), COUNT_MS))
  return item
}

/** A pass for the channel, for a person who has just been let in to this very query. */
export async function passFor(
  user: string,
  item: string,
  query: PushedQuery,
  seconds: { seconds: number; joinSeconds: number },
) {
  if (!feed || !isChannelOf(item, query)) return undefined
  if (item.includes(`/${POD}-`) && !watched.has(query.key)) return undefined
  const reply = await feed.call('itemToken', { user, circle: circleOf(item), ...seconds })
  return reply.is === 'done' ? reply.answer.token : undefined
}

/** The pod does not see a tab leave, the gate does. */
async function count(): Promise<void> {
  const all = [...watched.values()]
  for (let from = 0; from < all.length; from += CIRCLES_MAX) {
    /* oxlint-disable-next-line no-await-in-loop -- the gate counts once in a second, so the rest cost it nothing */
    await countSome(all.slice(from, from + CIRCLES_MAX))
  }
}

async function countSome(all: readonly Watched[]): Promise<void> {
  const reply = await feed?.call('listeners', { circles: all.map(({ item }) => circleOf(item)) })
  if (reply?.is !== 'done') return
  await Promise.all(
    all.map(async (query, index) => {
      if (performance.now() - query.bornAt < YOUNG_MS) return
      const isLeft = (reply.answer.counts[index] ?? 0) < STOP_WATCHERS
      if (isLeft && query.isLeft) await forget(query)
      query.isLeft = isLeft
    }),
  )
}

/** The query is about to run for the marks. Returns what to do with the outcome; `undefined`: the run has failed. */
export function noteRun(key: string): (ran?: Ran) => void {
  const query = watched.get(key)
  if (!query) return () => {}
  const isAwaited = query.isAwaited
  query.isAwaited = false
  return (ran) => {
    if (watched.get(key) !== query) return
    if (!ran) {
      void tell(query, {})
      return
    }
    const { state, at } = ran
    if (state === undefined || isDear(key)) {
      void forget(query)
      return
    }
    const { last } = query
    const isSame = last.name === state.name
    query.isTold = !isSame || isAwaited
    if (!query.isTold) return
    const text = isSame ? undefined : differenceOf(last, state)
    query.last = printOf(state)
    const isFit = text !== undefined && Buffer.byteLength(text) + 200 < MESSAGE_BYTES_MAX
    void tell(query, { at, to: state.name, ...(isFit && { difference: JSON.parse(text) }) })
  }
}

/** The next push waits a little longer than the next run would. A run that has told nothing holds back no push. */
export const hasPushed = (key: string): boolean => watched.get(key)?.isTold === true

/** Changes that this pod has just seen. */
export function hear(messages: readonly ChangesMessage[] | undefined): void {
  for (const query of watched.values()) {
    const isTouched =
      messages === undefined ||
      messages.some(
        ({ to, frame }) => query.tables.includes(frame.t) && (to.includes(query.scope) || to.includes('all')),
      )
    if (!isTouched || query.isAwaited) continue
    query.isAwaited = true
    query.run().catch((error: unknown) => {
      logger.warn('запрос с рассылкой не выполнен, вкладки прочитают сами', {
        error: error instanceof Error ? error.name : '',
      })
    })
  }
}

export function startPushes(next: PushFeed): void {
  feed = next
}

/** The tabs go to another pod at once and do not wait for what will not come. */
export async function stopPushes(): Promise<void> {
  await Promise.all([...watched.values()].map(forget))
  feed = undefined
}
