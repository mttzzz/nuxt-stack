/* WHAT A PORTAL SENDS, and what it owes. A write of a person never fails and hardly waits because of live updates, so whatever the gate has
   not taken stays here and is paid when the gate is back. The debt is not the messages but what makes up for them: a circle is told to
   read its screens again, and what goes to `all`, always a mark, is sent as it was: `@resync` would have every tab of the portal read
   everything. It lives in the memory of the pod, the last attempt is `idle()` at the shutdown. */

import { setTimeout as sleep } from 'node:timers/promises'

import { createTransientGate } from '../postgres/transient.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { createLogThrottle } from '../sentry/runtime/utils/log-throttle.ts'
import { withDeadline } from '../server/deadline.ts'
import type { Fate } from './changes/merge.ts'
import { callGate, FULL, type Gate, gateFromEnv, isBarred, type Reply } from './gate-client.ts'
import { outside } from './outside.ts'
import { CALL_MS, DELIVER_MS, QUESTION_MS, WAIT_MS } from './patience.ts'
import { type Circle, CIRCLES_MAX, type Frame, type GateCalls, isCircle, MESSAGE_BYTES_MAX } from './protocol.ts'
import { count } from './stats.ts'

/* A burst of losses is paid at once; while the gate is silent the pause doubles up to the second number. */
const FIRST_PAUSE_MS = 500
const PAUSE_MAX_MS = 10_000
/* Between the repeats of one `deliver`, doubled each time. */
const REPEAT_MS = 100
/* So many times in a row there was no room for the debt: by then the rate has recovered, so it is the memory, and that takes minutes. */
const FULL_MAX = 3
/* More is not a list of people but the portal. */
const OWED_CIRCLES_MAX = 1_000
const OWED_MARKS_MAX = 50
/* What the gate takes in one call. */
const CALL_MESSAGES = 100

const RESYNC: Frame = { t: '@resync' }

type Message = Omit<GateCalls['publish']['body']['messages'][number], 'to'> & { to: readonly Circle[] }

/* The key of a lost message goes with its debt: if the message has got through after all, what makes up for it is not written. */
interface Debt {
  /** Of whatever was never sent or was lost more than once: then one of the messages may have got through and another not. */
  key: string
  circles: Map<Circle, string>
  /** Frames for `all`, as JSON: the same mark is owed once. */
  marks: Map<string, string>
  /** Whose connections are to be closed: they come back with the circles of the moment. */
  people: Set<string>
}

/** A message as it goes in a call: a long list of circles is cut, `at` says which message it is a part of. */
interface Part {
  at: number
  message: Message
}
interface Sent extends Part {
  fate: Fate
  reply: Reply<'publish'>
}

const isToAll = ({ message: { to } }: Part): boolean => to.length === 1 && to[0] === 'all'

/** Parts in calls the gate will take. What goes to everybody goes by itself: it gets through when there is no room for the rest. */
function callsOf(parts: readonly Part[]): Part[][] {
  const calls: Part[][] = []
  for (const group of [parts.filter((part) => isToAll(part)), parts.filter((part) => !isToAll(part))]) {
    let circles = CIRCLES_MAX
    for (const { at, message } of group) {
      for (let from = 0; from < message.to.length; from += CIRCLES_MAX) {
        const to = message.to.slice(from, from + CIRCLES_MAX)
        circles += to.length
        if (circles > CIRCLES_MAX || calls.at(-1)?.length === CALL_MESSAGES) {
          calls.push([])
          circles = to.length
        }
        calls.at(-1)!.push({ at, message: { ...message, to } })
      }
    }
  }
  return calls
}

const partsOf = (messages: readonly Message[]): Part[] => messages.map((message, at) => ({ at, message }))
/** The call itself was not heard. */
const isUnheard = ({ fate, reply }: Sent): boolean => fate === 'lost' && reply.is === 'lost'

/* Of the parts of one message the worst counts. */
const FATES: readonly Fate[] = ['told', 'refused', 'full']
const worst = (one: Fate, other: Fate): Fate => (FATES.indexOf(one) > FATES.indexOf(other) ? one : other)

const nothing = (): Debt => ({ key: crypto.randomUUID(), circles: new Map(), marks: new Map(), people: new Set() })

export const logger = createLogger('realtime')

export type Sender = ReturnType<typeof createSender>

export function createSender() {
  const losses = createLogThrottle(60_000)
  const isYoung = createTransientGate()
  const refusals = createLogThrottle(60_000)
  const mistakes = createLogThrottle(60 * 60_000)
  /** Calls under way, each counted from the tick it was asked in. */
  const pending = new Set<Promise<void>>()
  let debt = nothing()
  let timer: ReturnType<typeof setTimeout> | undefined
  let paying: Promise<void> | undefined
  let failures = 0
  let fullInARow = 0
  /* The last attempt to pay met silence: until one succeeds nothing else is sent, so that a dead gate holds neither the requests of
     people nor the connections of the process. */
  let isSilent = false
  /* A question is not owed, so there is nothing to pay that would find out whether the gate is back: one in a while is asked after all. */
  let askAgainAt = 0
  let unanswered = 0

  const size = (): number => debt.circles.size + debt.marks.size + debt.people.size

  async function call<Call extends keyof GateCalls>(
    gate: Gate,
    name: Call,
    body: GateCalls[Call]['body'],
    { about = name, ms }: { about?: string; ms?: number } = {},
  ): Promise<Reply<Call>> {
    const reply = await callGate(gate, name, body, ms)
    if (reply.is === 'done') askAgainAt = unanswered = 0
    else {
      const isFull = reply.status === FULL
      count(
        'calls_lost',
        1,
        isFull ? 'full' : isBarred(reply.status) ? 'barred' : reply.is === 'lost' ? 'silent' : 'refused',
      )
    }
    if (reply.is === 'lost' && !isBarred(reply.status)) {
      /* A gate that is being replaced loses a call or two, and they are said again. */
      const level = isYoung() ? 'info' : 'warn'
      const suppressed = losses(level)
      if (suppressed !== undefined)
        logger[level](`шлюз живых сообщений не принял вызов: ${reply.why}`, { call: name, suppressed })
    } else if (reply.is !== 'done') {
      const suppressed = refusals(`${about} ${reply.why}`)
      if (suppressed !== undefined) logger.error(`шлюз отказал: ${about}`, { why: reply.why, suppressed })
    } else if (isSilent) {
      /* It is back, and somebody else has found it out before the pause was over. */
      void pay()
    }
    return reply
  }

  /** `key`: of the message that was lost; none when it was not sent at all. */
  function owe(to: readonly Circle[], frame: Frame, key = debt.key): void {
    for (const circle of to) {
      if (circle === 'all') add(debt.marks, JSON.stringify({ ...frame, i: undefined }), key)
      else add(debt.circles, circle, key)
    }
    if (debt.circles.size > OWED_CIRCLES_MAX || debt.marks.size > OWED_MARKS_MAX) oweEverybody()
    schedule()
  }

  function add<Owed>(list: Map<Owed, string>, owed: Owed, key: string): void {
    list.set(owed, (list.get(owed) ?? key) === key ? key : debt.key)
  }

  function oweEverybody(): void {
    debt.circles.clear()
    debt.marks = new Map([[JSON.stringify(RESYNC), debt.key]])
  }

  function schedule(): void {
    if (timer !== undefined || paying !== undefined || size() === 0) return
    timer = outside(() => setTimeout(() => void pay(), Math.min(FIRST_PAUSE_MS * 2 ** failures, PAUSE_MAX_MS)))
    /* A script that has sent what it had to is not held by a gate that is down. */
    timer.unref()
  }

  function pay(ms = CALL_MS): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    /* The debt is of all who have told something. */
    paying ??= outside(attempt, ms).finally(() => {
      paying = undefined
      schedule()
    })
    return paying
  }

  async function attempt(ms: number): Promise<void> {
    const gate = gateFromEnv()
    if (!gate) return
    /* Taken whole: what is lost from here on is a debt of its own, whatever becomes of this attempt. */
    const taken = debt
    debt = nothing()
    const messages: Message[] = [
      ...Array.from(
        Map.groupBy(taken.circles, ([, key]) => key),
        ([key, owed]): Message => ({ to: owed.map(([circle]) => circle), frame: RESYNC, key }),
      ),
      ...Array.from(taken.marks, ([mark, key]): Message => ({ to: ['all'], frame: JSON.parse(mark), key })),
    ]
    const sent = await publish(gate, partsOf(messages), ms)
    for (const { message, fate } of sent) {
      if (fate === 'lost' || fate === 'full') owe(message.to, message.frame, message.key)
    }
    if (sent.some(({ message, fate }) => fate === 'told' && message.frame.t === '@resync')) count('resyncs', 1, 'debt')
    fullInARow = sent.some(({ fate }) => fate === 'full') ? fullInARow + 1 : 0
    if (fullInARow >= FULL_MAX) oweEverybody()
    let isLost = sent.some((part) => isUnheard(part))
    for (const user of taken.people) {
      /* oxlint-disable-next-line no-await-in-loop -- the first silence answers for the rest */
      if (!isLost) isLost = (await call(gate, 'disconnect', { user }, { ms })).is === 'lost'
      if (isLost) debt.people.add(user)
    }
    isSilent = isLost
    failures = size() > 0 && fullInARow < FULL_MAX ? failures + 1 : 0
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

  /** Every part with what has become of it. */
  async function publish(gate: Gate, parts: readonly Part[], ms = CALL_MS): Promise<Sent[]> {
    const deadline = performance.now() + ms
    const calls = callsOf(parts).map(async (own): Promise<Sent[]> => {
      const about = Array.from(new Set(own.map(({ message }) => message.frame.t))).join()
      const reply = await call(gate, 'publish', { messages: own.map(({ message }) => message) }, { about, ms })
      const became = (fateOf: (index: number) => Fate): Sent[] =>
        own.map((part, index) => ({ ...part, fate: fateOf(index), reply }))
      if (reply.is === 'done') return became((index) => (reply.answer.published[index] === false ? 'lost' : 'told'))
      if (reply.is === 'lost') return became(() => (reply.status === FULL ? 'full' : 'lost'))
      /* One wrong message among a hundred is refused with all of them: each by itself, and the defect hits only its own. */
      const left = deadline - performance.now()
      if (own.length === 1 || left < 1) return became(() => (own.length === 1 ? 'refused' : 'lost'))
      return (await Promise.all(own.map((part) => publish(gate, [part], left)))).flat()
    })
    return (await Promise.all(calls)).flat()
  }

  const isHeard = (): boolean => gateFromEnv() !== undefined && !isSilent && performance.now() >= askAgainAt

  async function renew(user: string, work: (gate: Gate) => Promise<Reply<'disconnect' | 'move'>>): Promise<void> {
    const gate = gateFromEnv()
    if (!gate) return
    if (!isSilent && (await work(gate)).is !== 'lost') return
    debt.people.add(user)
    schedule()
  }

  return {
    call,

    /** Is a question worth asking now: a page would wait for nothing. */
    isHeard,

    /** For an answer worth nothing later: `undefined` when the gate does not know, and at once while it is silent. */
    async ask<Call extends 'present' | 'positions'>(
      name: Call,
      body: GateCalls[Call]['body'],
    ): Promise<GateCalls[Call]['answer'] | undefined> {
      const gate = gateFromEnv()
      if (!gate || !isHeard()) return undefined
      const reply = await call(gate, name, body, { ms: QUESTION_MS })
      if (reply.is === 'done') return reply.answer
      if (reply.is === 'lost' && reply.status !== FULL && performance.now() >= askAgainAt) {
        askAgainAt = performance.now() + Math.min(FIRST_PAUSE_MS * 2 ** unanswered, PAUSE_MAX_MS)
        unanswered += 1
      }
      return undefined
    },

    /** Without the circles that are none: the gate would refuse the whole call for one of them, and nobody can be in it. `complaint` names
     *  the function that has given them, and stands in the log once. */
    circlesOf(
      asked: readonly Circle[],
      complaint: string,
      isAllowed: (circle: Circle) => boolean = () => true,
    ): Circle[] {
      const { taken = [], wrong } = Object.groupBy(asked, (circle) =>
        isCircle(circle) && isAllowed(circle) ? 'taken' : 'wrong',
      )
      const suppressed = wrong && mistakes(complaint)
      if (suppressed !== undefined) logger.error(complaint, { circles: wrong?.slice(0, 10), suppressed })
      return taken
    },

    /** For the reader of changed tables: what has become of every message. What is lost is said again with the same key while there is time;
     *  nothing is owed here. `ages`: by topic, how many ms ago the oldest of its changes was made. */
    async deliver(
      messages: readonly Message[],
      ms = DELIVER_MS,
      ages: ReadonlyMap<string, number> = new Map(),
    ): Promise<Fate[]> {
      const gate = gateFromEnv()
      if (!gate) return messages.map(() => 'lost')
      const startedAt = performance.now()
      const deadline = startedAt + ms
      /* Said again, it is older by the time that has passed. */
      const aged = (part: Part): Part => {
        const age = ages.get(part.message.frame.t)
        if (age === undefined) return part
        return { ...part, message: { ...part.message, age: Math.round(age + performance.now() - startedAt) } }
      }
      const fates = messages.map((): Fate => 'told')
      let left = partsOf(messages.map((message) => ({ ...message, key: message.key ?? crypto.randomUUID() })))
      for (let pause = REPEAT_MS; ; pause *= 2) {
        /* oxlint-disable-next-line no-await-in-loop -- the repeats go one after another */
        const sent = await publish(gate, left.map(aged), Math.min(deadline - performance.now(), CALL_MS))
        left = sent.filter(({ fate }) => fate === 'lost')
        for (const { at, fate } of sent) if (fate !== 'lost') fates[at] = worst(fates[at]!, fate)
        /* A gate that does not let this pod in will not in a second either: another pod may be let in. */
        const isOver = sent.some(({ reply }) => reply.is === 'lost' && isBarred(reply.status))
        if (left.length === 0 || isOver || performance.now() + pause >= deadline) break
        /* oxlint-disable-next-line no-await-in-loop */
        await sleep(pause)
      }
      for (const { at } of left) fates[at] = 'lost'
      return fates
    },

    /** A message of the portal; the caller has checked the circles. */
    send: (to: readonly Circle[], frame: Extract<Frame, { d?: unknown }>, key?: string): Promise<void> =>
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
          if (isSilent) {
            owe(to, frame, key)
            return
          }
          const sent = await publish(gate, partsOf([{ to, frame, key: key ?? crypto.randomUUID() }]))
          for (const { message, fate } of sent) {
            if (fate === 'lost' || fate === 'full') owe(message.to, frame, message.key)
          }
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
      /* The shutdown has a few seconds for all of it. */
      if (size() > 0) await pay(QUESTION_MS)
      if (size() > 0)
        logger.warn('живые сообщения не доставлены, вкладки узнают о них при следующем чтении', { count: size() })
    },
  }
}
