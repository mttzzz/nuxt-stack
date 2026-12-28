/* WHAT A PORTAL SENDS, and what it owes. A write of a person never fails and hardly waits because of live updates, so whatever the gate has
   not taken stays here and is paid when the gate is back. The debt is not the messages but what makes up for them: a circle is told to
   read its screens again, and what goes to `all`, always a mark, is sent as it was: `@resync` would have every tab of the portal read
   everything. It lives in the memory of the pod, the last attempt is `idle()` at the shutdown. */

import { createLogger } from '../sentry/runtime/logger.ts'
import { createLogThrottle } from '../sentry/runtime/utils/log-throttle.ts'
import { withDeadline } from '../server/deadline.ts'
import type { Fate } from './changes/merge.ts'
import { callGate, type Gate, gateFromEnv, type Reply } from './gate-client.ts'
import { type Circle, type Frame, type GateCalls, MESSAGE_BYTES_MAX } from './protocol.ts'

/** How long a request of a person is held; the call itself goes on. */
export const WAIT_MS = 150
/* A burst of losses is paid at once; while the gate is silent the pause doubles up to the second number. */
const FIRST_PAUSE_MS = 500
const PAUSE_MAX_MS = 10_000
/* More is not a list of people but the portal. */
const OWED_CIRCLES_MAX = 1_000
const OWED_MARKS_MAX = 50
/* What the gate takes in one call. */
const CALL_MESSAGES = 100
const CALL_CIRCLES = 1_000
const FULL = 429

const RESYNC: Frame = { t: '@resync' }

type Message = GateCalls['publish']['body']['messages'][number]

interface Debt {
  circles: Set<Circle>
  /** Frames for `all`, as JSON: the same mark is owed once. */
  marks: Set<string>
  /** Whose connections are to be closed: they come back with the circles of the moment. */
  people: Set<string>
}

interface Outcome {
  lost: readonly Message[]
  isLost: boolean
  /** The gate has no room for so many circles now. */
  isFull?: boolean
  refused?: readonly Message[]
}

const outcomeOf = (parts: readonly Outcome[]): Outcome => ({
  lost: parts.flatMap(({ lost }) => lost),
  isLost: parts.some(({ isLost }) => isLost),
  isFull: parts.some(({ isFull }) => isFull),
  refused: parts.flatMap(({ refused = [] }) => refused),
})

/** Messages in calls the gate will take: a long list of circles is cut too. */
function callsOf(messages: readonly Message[]): Message[][] {
  const calls: Message[][] = []
  let circles = CALL_CIRCLES
  for (const message of messages) {
    for (let at = 0; at < message.to.length; at += CALL_CIRCLES) {
      const to = message.to.slice(at, at + CALL_CIRCLES)
      circles += to.length
      if (circles > CALL_CIRCLES || calls.at(-1)?.length === CALL_MESSAGES) {
        calls.push([])
        circles = to.length
      }
      calls.at(-1)!.push({ ...message, to })
    }
  }
  return calls
}

const nothing = (): Debt => ({ circles: new Set(), marks: new Set(), people: new Set() })

export const logger = createLogger('realtime')

export type Sender = ReturnType<typeof createSender>

export function createSender() {
  const losses = createLogThrottle(60_000)
  const refusals = createLogThrottle(60_000)
  /** Calls under way, each counted from the tick it was asked in. */
  const pending = new Set<Promise<void>>()
  let debt = nothing()
  let timer: ReturnType<typeof setTimeout> | undefined
  let paying: Promise<void> | undefined
  let failures = 0
  /* The last attempt to pay met silence: until one succeeds nothing else is sent, so that a dead gate holds neither the requests of
     people nor the connections of the process. */
  let isSilent = false

  const size = (): number => debt.circles.size + debt.marks.size + debt.people.size

  async function call<Call extends keyof GateCalls>(
    gate: Gate,
    name: Call,
    body: GateCalls[Call]['body'],
    about: string = name,
  ): Promise<Reply<Call>> {
    const reply = await callGate(gate, name, body)
    if (reply.is === 'lost') {
      const suppressed = losses('')
      if (suppressed !== undefined)
        logger.warn(`шлюз живых сообщений не принял вызов: ${reply.why}`, { call: name, suppressed })
    } else if (reply.is === 'refused') {
      const suppressed = refusals(`${about} ${reply.why}`)
      if (suppressed !== undefined) logger.error(`шлюз отказал: ${about}`, { why: reply.why, suppressed })
    } else if (isSilent) {
      /* It is back, and somebody else has found it out before the pause was over. */
      void pay()
    }
    return reply
  }

  function owe(to: readonly Circle[], frame: Frame): void {
    for (const circle of to) {
      if (circle === 'all') debt.marks.add(JSON.stringify({ ...frame, i: undefined }))
      else debt.circles.add(circle)
    }
    if (debt.circles.size > OWED_CIRCLES_MAX || debt.marks.size > OWED_MARKS_MAX) {
      debt.circles.clear()
      debt.marks = new Set([JSON.stringify(RESYNC)])
    }
    schedule()
  }

  function schedule(): void {
    if (timer !== undefined || paying !== undefined || size() === 0) return
    timer = setTimeout(() => void pay(), Math.min(FIRST_PAUSE_MS * 2 ** failures, PAUSE_MAX_MS))
    /* A script that has sent what it had to is not held by a gate that is down. */
    timer.unref()
  }

  function pay(): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    paying ??= attempt().finally(() => {
      paying = undefined
      schedule()
    })
    return paying
  }

  async function attempt(): Promise<void> {
    const gate = gateFromEnv()
    if (!gate) return
    /* Taken whole: what is lost from here on is a debt of its own, whatever becomes of this attempt. */
    const taken = debt
    debt = nothing()
    const messages: Message[] = [
      ...(taken.circles.size > 0 ? [{ to: [...taken.circles], frame: RESYNC }] : []),
      ...Array.from(taken.marks, (mark): Message => ({ to: ['all'], frame: JSON.parse(mark) })),
    ]
    const { lost, isLost: isUnheard } = await publish(gate, messages)
    for (const { to, frame } of lost) owe(to, frame)
    let isLost = isUnheard
    for (const user of taken.people) {
      /* oxlint-disable-next-line no-await-in-loop -- the first silence answers for the rest */
      if (!isLost) isLost = (await call(gate, 'disconnect', { user })).is === 'lost'
      if (isLost) debt.people.add(user)
    }
    isSilent = isLost
    failures = size() > 0 ? failures + 1 : 0
  }

  /** Counts the work from this very tick and holds the caller for a moment only. */
  async function hold(work: Promise<void>, what: string): Promise<void> {
    const settled = work.catch((error: unknown) => {
      logger.error(`не отправлено: ${what}`, error)
    })
    pending.add(settled)
    void settled.finally(() => pending.delete(settled))
    await withDeadline(settled, WAIT_MS)
  }

  /** What the gate has not taken and may take later; `isLost`: it was not heard at all. What it refuses is refused for good. */
  async function publish(gate: Gate, messages: readonly Message[]): Promise<Outcome> {
    const outcomes = await Promise.all(
      callsOf(messages).map(async (part): Promise<Outcome> => {
        const about = Array.from(new Set(part.map(({ frame }) => frame.t))).join()
        const reply = await call(gate, 'publish', { messages: part }, about)
        if (reply.is === 'lost') return { lost: part, isLost: true, isFull: reply.status === FULL }
        if (reply.is === 'done') {
          return { lost: part.filter((_message, index) => reply.answer.published[index] === false), isLost: false }
        }
        const isWrong = reply.status === 413 || reply.status === 422
        /* One wrong message among a hundred is refused with all of them: each by itself, and the defect hits only its own. */
        if (!isWrong || part.length === 1) return { lost: [], isLost: false, refused: part }
        return outcomeOf(await Promise.all(part.map((message) => publish(gate, [message]))))
      }),
    )
    return outcomeOf(outcomes)
  }

  async function renew(user: string, work: (gate: Gate) => Promise<Reply<'disconnect' | 'move'>>): Promise<void> {
    const gate = gateFromEnv()
    if (!gate) return
    if (!isSilent && (await work(gate)).is !== 'lost') return
    debt.people.add(user)
    schedule()
  }

  return {
    call,
    /** Not worth asking now: a page would wait for nothing. */
    isSilent: (): boolean => isSilent,

    /** For the reader of changed tables, which decides itself what to do with what was not told; nothing is owed here. */
    async deliver(messages: readonly Message[]): Promise<Fate[]> {
      const gate = gateFromEnv()
      if (!gate) return messages.map(() => 'lost')
      const { lost, isFull, refused = [] } = await publish(gate, messages)
      const framesOf = (some: readonly Message[]) => new Set(some.map(({ frame }) => frame))
      const [lostFrames, refusedFrames] = [framesOf(lost), framesOf(refused)]
      return messages.map(({ frame }) =>
        lostFrames.has(frame) ? (isFull ? 'full' : 'lost') : refusedFrames.has(frame) ? 'refused' : 'told',
      )
    },

    /** A message of the portal; the caller has checked the circles. */
    send: (
      to: readonly Circle[],
      frame: Extract<Frame, { d?: unknown }>,
      key: string = crypto.randomUUID(),
    ): Promise<void> =>
      hold(
        (async () => {
          const bytes = Buffer.byteLength(JSON.stringify(frame))
          if (bytes > MESSAGE_BYTES_MAX) {
            logger.error(`${frame.t}: больше ${MESSAGE_BYTES_MAX} байт: пошлите отметку, вкладка прочитает сама`, {
              bytes,
            })
            return
          }
          const gate = gateFromEnv()
          if (!gate) return
          const { lost } = isSilent ? { lost: [{ to, frame }] } : await publish(gate, [{ to, frame, key }])
          for (const message of lost) owe(message.to, message.frame)
        })(),
        frame.t,
      ),

    end: (users: readonly string[]): Promise<void> =>
      hold(
        (async () => {
          await Promise.all(
            Array.from(new Set(users), (user) => renew(user, (gate) => call(gate, 'disconnect', { user }))),
          )
        })(),
        'end',
      ),

    /** A move that was lost becomes a new connection: it comes with the right circles. */
    move: (user: string, join: readonly Circle[], leave: readonly Circle[]): Promise<void> =>
      hold(
        renew(user, (gate) => call(gate, 'move', { user, join, leave })),
        'move',
      ),

    /** Waits for the calls under way and pays the debt once more, without the pause. */
    async idle(): Promise<void> {
      /* oxlint-disable-next-line no-await-in-loop -- what has come meanwhile is waited for too */
      while (pending.size > 0) await Promise.all(pending)
      await paying
      if (size() > 0) await pay()
      if (size() > 0)
        logger.warn('живые сообщения не доставлены, вкладки узнают о них при следующем чтении', { count: size() })
    },
  }
}
