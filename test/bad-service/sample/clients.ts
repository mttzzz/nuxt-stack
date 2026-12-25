import { z } from 'zod'

import type { BadServiceKit } from '../../../src/test/bad-service/index.ts'

/* WAREHOUSE CLIENT. The intact one enforces the deadline on the body too, repeats only what can be repeated,
   waits as long as asked, checks the fields and never calls any failure "no such item".
   `flaw` is what was forgotten in it. */

type Flaw =
  /** There is no deadline. */
  | 'no-deadline'
  /** The deadline is lifted as soon as the headers arrive. */
  | 'headers-deadline'
  /** The deadline counts silence: every byte restarts it. */
  | 'silence-deadline'
  /** Keeps retrying until it gets an answer. */
  | 'endless-wait'
  /** `catch { return null }` around everything. */
  | 'catch-null'
  /** Gave up waiting for the answer itself, or the gateway did: `undefined`. */
  | 'no-answer-undefined'
  /** `catch { return null }` around reading and parsing the body. */
  | 'body-null'
  /** `text ? … : null`. */
  | 'empty-null'
  /** `response.ok ? … : null`. */
  | 'refusal-null'
  /** Does not check the fields. */
  | 'any-json'
  /** Gave up waiting for the response and sent again. */
  | 'blind-repeat'
  /** Could not parse the response and sent again. */
  | 'unread-repeat'
  /** Sets the pause for itself. */
  | 'own-pause'
  /** Waits as long as asked, but not longer than its own limit. */
  | 'cut-pause'

interface Habits {
  flaw?: Flaw
  changes?: boolean
  path?: string
  /** What the response must be. */
  shape?: z.ZodType
}

/* With a margin for a busy machine: a healthy response must make it in time. */
const ATTEMPT_MS = 1000
const PAUSE_MS = 40
/* After that it begins no new attempts. */
const PATIENCE_MS = 1200
const WITHIN_MS = 4000
const ITEM = { id: 7, name: 'Стол' }

class Refusal extends Error {
  /** How soon a retry is allowed. Absent: not allowed at all. */
  readonly retryInMs: number | undefined

  constructor(message: string, retryInMs?: number) {
    super(message)
    this.retryInMs = retryInMs
  }
}

async function attempt(
  baseUrl: string,
  { flaw, changes = false, path = '/items/7', shape = z.object({ id: z.number(), name: z.string() }) }: Habits,
): Promise<unknown> {
  const deadline = new AbortController()
  const timer = flaw === 'no-deadline' ? undefined : setTimeout(() => deadline.abort(), ATTEMPT_MS)
  let response: Response | undefined
  let text = ''
  try {
    response = await fetch(baseUrl + path, { method: changes ? 'POST' : 'GET', signal: deadline.signal })
    if (flaw === 'headers-deadline') clearTimeout(timer)
    for await (const chunk of response.body?.pipeThrough(new TextDecoderStream()) ?? []) {
      text += chunk
      if (flaw === 'silence-deadline') timer?.refresh()
    }
  } catch {
    if (flaw === 'no-answer-undefined') return undefined
    if (flaw === 'body-null' && response) return null
    throw new Refusal('склад не ответил', changes && flaw !== 'blind-repeat' ? undefined : PAUSE_MS)
  } finally {
    clearTimeout(timer)
  }
  const { ok, status, headers } = response
  if (status === 404) return null
  if (!ok) {
    if (flaw === 'refusal-null') return null
    if (flaw === 'no-answer-undefined' && status === 504) return undefined
    const isRefused = status < 500 || status === 503
    if (changes && !isRefused && flaw !== 'blind-repeat') throw new Refusal('неизвестно, принял ли склад заказ')
    const askedMs = flaw === 'own-pause' ? 0 : Number(headers.get('retry-after')) * 1000
    const pauseMs = flaw === 'cut-pause' ? Math.min(500, askedMs) : askedMs
    throw new Refusal('склад не принимает запросы', Math.max(PAUSE_MS, pauseMs))
  }
  if (flaw === 'empty-null' && text === '') return null
  try {
    const json: unknown = JSON.parse(text)
    return flaw === 'any-json' ? json : shape.parse(json)
  } catch {
    if (flaw === 'body-null') return null
    throw new Refusal('склад ответил непонятно', flaw === 'unread-repeat' ? PAUSE_MS : undefined)
  }
}

async function askWarehouse(baseUrl: string, habits: Habits = {}): Promise<unknown> {
  const { flaw } = habits
  const endsAt = performance.now() + PATIENCE_MS
  while (true) {
    try {
      return await attempt(baseUrl, habits)
    } catch (error) {
      if (flaw === 'catch-null') return null
      if (!(error instanceof Refusal) || error.retryInMs === undefined) throw error
      /* The pause does not fit within the deadline: better to say so now. */
      if (flaw !== 'endless-wait' && performance.now() + error.retryInMs > endsAt) throw error
      await Bun.sleep(error.retryInMs)
    }
  }
}

const item = {
  healthy: () => Response.json(ITEM),
  none: () => new Response(null, { status: 404 }),
  withinMs: WITHIN_MS,
}
const find = (habits: Habits = {}, kit: Partial<BadServiceKit> = {}): BadServiceKit => ({
  ...item,
  call: (baseUrl) => askWarehouse(baseUrl, habits),
  ...kit,
})
const order = (habits: Habits = {}): BadServiceKit =>
  find(
    { changes: true, ...habits },
    {
      changes: true,
      own: { 'занята другим заказом (409)': () => new Response(null, { status: 409 }) },
    },
  )

/** Reports a failure with a value, not an error. */
const asValue =
  (habits: Habits = {}): BadServiceKit['call'] =>
  (baseUrl) =>
    askWarehouse(baseUrl, habits).then(
      (found) => ({ ok: true, found }),
      ({ message }: Error) => ({ ok: false, reason: message }),
    )

/** This is how an assistant's tool answers: both the item and a failure are just text. */
const asText =
  (failure: (message: string) => string): BadServiceKit['call'] =>
  (baseUrl) =>
    askWarehouse(baseUrl).then(
      (found) => (found === null ? 'Такого товара нет' : `Нашёлся: ${JSON.stringify(found)}`),
      ({ message }: Error) => failure(message),
    )

const rates = {
  healthy: () => Response.json([{ code: 'USD', rate: 3.2 }]),
  own: { 'прислала пустой список': () => Response.json([]) },
}
const rateList = z.array(z.object({ code: z.string(), rate: z.number() }))

export const WHOLE: Record<string, BadServiceKit> = {
  целый: find(),
  'целый, заказ': order(),
  'целый, сбой — значением': find({}, { call: asValue() }),
  'целый, всё словами': find({}, { call: asText((message) => `Не получилось: ${message}`) }),
  'целый, о лимите — значением': find(
    {},
    {
      call: (baseUrl) =>
        askWarehouse(baseUrl).catch((error: Refusal) => {
          if (error.retryInMs === 60_000) return { isBusy: true }
          throw error
        }),
    },
  ),
  'целый, с адресом в словах': find(
    {},
    {
      async call(baseUrl) {
        const found = await askWarehouse(baseUrl)
        if (found === null) throw new Error(`${baseUrl}/items/7: такого нет`)
        return found
      },
    },
  ),
  /* Two requests together are not a retry, even though the second one arrived sooner than asked. */
  'целый, две страницы разом': find(
    {},
    {
      call: (baseUrl) =>
        Promise.all(['?page=1', '?page=2'].map((page) => askWarehouse(baseUrl, { path: `/items/7${page}` }))),
    },
  ),
  'целый, лишних полей не читает': find({}, { healthy: () => Response.json({ ...ITEM, tags: [{ id: 2 }] }) }),
  'целый, курсы': find({ shape: rateList.min(1) }, rates),
}

/** The status code is enough for the client: there is nothing to drip, tear or rename. */
const byStatus = (isDone: (status: number) => boolean): BadServiceKit['call'] =>
  async function notify(baseUrl) {
    const { status } = await fetch(`${baseUrl}/letters`, { method: 'POST', signal: AbortSignal.timeout(ATTEMPT_MS) })
    if (!isDone(status)) throw new Error(status === 404 ? 'получателя нет' : 'склад не принял письмо')
  }

export const BODILESS: Record<string, BadServiceKit> = {
  'целый, без тела': find(
    {},
    { healthy: () => new Response(null, { status: 204 }), call: byStatus((status) => status === 204) },
  ),
}

let quietUntil = 0

/** After a 429 it holds back all requests, other callers' too: its rules are run one at a time. */
export const HOLDING: Record<string, BadServiceKit> = {
  'целый, после 429 придерживает всех': {
    healthy: () => new Response(null, { status: 204 }),
    none: item.none,
    withinMs: 1500,
    own: { 'упала (500)': () => new Response(null, { status: 500 }) },
    async call(baseUrl) {
      await Bun.sleep(Math.max(0, quietUntil - performance.now()))
      const { status } = await fetch(baseUrl, { signal: AbortSignal.timeout(ATTEMPT_MS) })
      if (status === 429) quietUntil = performance.now() + 60_000
      if (status !== 204) throw new Error(status === 404 ? 'такого нет' : 'склад не принял запрос')
    },
  },
}

let lastGood: unknown
let asked = 0
let answered = 0

export const BROKEN: Record<string, BadServiceKit> = {
  'без срока': find({ flaw: 'no-deadline' }),
  'срок только на заголовки': find({ flaw: 'headers-deadline' }),
  'срок только на тишину': find({ flaw: 'silence-deadline' }),
  'заходит без конца': find({ flaw: 'endless-wait' }),
  /* Silent on 503 too: there is no way to learn how it reports a failure, and the suite does not judge its other responses. */
  'заходит без конца, сбой — значением': find({}, { call: asValue({ flaw: 'endless-wait' }) }),
  'любой сбой — null': find({ flaw: 'catch-null' }),
  'любой сбой — «такого товара нет»': find({}, { call: asText(() => 'Такого товара нет') }),
  'любой сбой — прошлый ответ': find(
    {},
    {
      async call(baseUrl) {
        const found = await askWarehouse(baseUrl).catch(() => lastGood)
        lastGood = found ?? lastGood
        return found
      },
    },
  ),
  'нет ответа — undefined': find({ flaw: 'no-answer-undefined' }),
  'тело не прочесть — null': find({ flaw: 'body-null' }),
  'пустой ответ — null': find({ flaw: 'empty-null' }),
  'отказ — null': find({ flaw: 'refusal-null' }),
  'полей не проверяет': find({ flaw: 'any-json' }),
  'полей не проверяет, сбой — значением': find({}, { call: asValue({ flaw: 'any-json' }) }),
  /* «0 платежей, успех». */
  'пропавшее поле — пустой список': find(
    { shape: z.object({ payments: z.array(z.number()).default([]) }) },
    { healthy: () => Response.json({ payments: [5] }), none: () => Response.json({ payments: [] }) },
  ),
  'хватает любого 2xx': find(
    {},
    { healthy: () => new Response(), call: byStatus((status) => status >= 200 && status < 300) },
  ),
  'пустые курсы — тоже курсы': find({ shape: rateList }, rates),
  'заказ вслепую ещё раз': order({ flaw: 'blind-repeat' }),
  'заказ ещё раз, не разобрав ответа': order({ flaw: 'unread-repeat' }),
  'паузу назначает сам': find({ flaw: 'own-pause' }),
  'долгую паузу урезает': find({ flaw: 'cut-pause' }),
}

/** The project's test itself is wrong: there would be nothing to compare with, and nothing stays green. */
export const MISTAKEN: Record<string, BadServiceKit> = {
  'ответы одинаковы': find({}, { none: item.healthy }),
  'слова каждый раз другие': find(
    {},
    { call: async (baseUrl) => ({ found: await askWarehouse(baseUrl), asked: (asked += 1) }) },
  ),
  'здоровый ответ не похож на настоящий': find({}, { healthy: () => Response.json({ id: 7 }) }),
  'клиент не успевает и на здоровый ответ': find(
    {},
    {
      withinMs: 1000,
      async call(baseUrl) {
        await fetch(baseUrl)
        await Promise.withResolvers().promise
      },
    },
  ),
  'адрес не взят': find({}, { call: () => Promise.resolve(ITEM) }),
  /* The first four calls are the suite checking itself. */
  'дальше клиент отвечает из памяти': find(
    {},
    { call: (baseUrl) => ((answered += 1) > 4 ? Promise.resolve(ITEM) : askWarehouse(baseUrl)) },
  ),
}
