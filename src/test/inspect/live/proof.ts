/* THE PROOF THAT A PAGE IS LIVE. The guards hold what is declared; here it is checked that the declared is true:
   - the tables the server has asked for an answer are the tables its query names;
   - none of them is a table the project has said nobody hears of;
   - a changed row of each of them reaches the tab. Most rows only flicker, changed and put back in one transaction: every trigger tells
     of them, and nobody can see a difference. A row the tab has not heard of may be none of the person's business, so the server itself is
     asked: the row is changed for a moment, and another answer to the same read means the person sees it and was not told.
   A busy machine is slow at all of this, so no time that has passed is an answer: «the tab has not heard» is said after a later message
   has reached it, and what could not be judged is a failure of the walk. */

import type { Response } from '@playwright/test'

import { type Circle, REREAD_HEADER, STATE_HEADER } from '../../../realtime/protocol.ts'
import { circlesOf, isHeardThrough, isThrough, tableOf } from '../../../realtime/through.ts'
import { checkout } from '../../guards/checkout.ts'
import { excusedTables } from '../../guards/live-tables.ts'
import type { TestStack } from '../../stack/index.ts'
import { type Reads, READS_PATH, ROUTE_HEADER } from '../../stack/reads.ts'
import type { Address } from '../addresses.ts'
import type { Finding, LiveRead } from '../browser/api.ts'
import { ofRequest } from '../steps/finding.ts'
import { limits, until, within } from '../wait.ts'
import type { InspectWindow } from '../window.ts'
import { readStill } from './answers.ts'
import { createRows, type Row } from './rows.ts'
import { readTables, type Table } from './tables.ts'

/* The first screen is waited for, then the SDK, the pass and the connection. */
const CONNECT_MS = 20_000
/* From the server's word that it has told to the frame in the tab: a tab that gets nothing for so long is not listening. */
const HEARD_MS = 30_000
/* A read of the page on its way. */
const QUIET_MS = 2_000
/* From a message to the read it causes: the pod may ask a tab to rest before it reads the same again. */
const READ_MS = 10_000
/* Other tabs of the walk touch rows, and this page reads again because of them. */
const ALONE_MS = 30_000
const UNTOLD = 'живые данные: сервер стенда не рассказывает об изменениях таблиц, смотрите его журнал'
/* Rows asked about one at a time: where the messages do not name them, and where the tab has not heard. */
const SINGLE_ROWS = 4
const SILENT_ROWS = 3

/** What a read of the page is answered with. */
interface Answer {
  read: LiveRead
  routes: Set<string>
  urls: Set<string>
  /** Every value in the bodies. */
  shown: Set<string>
}
interface Pair {
  answer: Answer
  table: Table
  rows: readonly Row[]
  isShown: boolean
  /** Those of them that were touched so that it can be said which the tab was told of. */
  asked: readonly Row[]
  /** Rows the tab was told of, through a circle the query hears. */
  told: Set<Row>
  /** Rows the tab was told of through circles that are not those the query names. */
  astray: Map<Row, Set<Circle>>
  /** When it heard of the first of them, in the order of the window. */
  heardAt?: number
}

export interface LiveReport {
  seen: { page: string; finding: Finding }[]
  /** Could not be checked, and why: the walk is not whole. */
  troubles: Set<string>
  /** Worth a look, no defect. */
  notes: Set<string>
}

export interface LiveWalk {
  role: string
  addresses: readonly Address[]
  open: () => Promise<InspectWindow>
  pool: number
  deadline: number
}

/** What the page got, not what has travelled: a live read is answered with what has changed since the former answer. */
export async function wholeAnswer(
  response: { headers: () => Record<string, string>; json: () => Promise<unknown>; url: () => string },
  request: { get: (url: string) => Promise<{ json: () => Promise<unknown> }> },
): Promise<unknown> {
  const { [STATE_HEADER]: state } = response.headers()
  const isWhole = state === undefined || state.startsWith('whole ')
  return (isWhole ? response : await request.get(response.url())).json()
}

function collect(value: unknown, into: Set<string>): void {
  if (typeof value === 'object' && value !== null) for (const each of Object.values(value)) collect(each, into)
  else if (typeof value === 'string' || typeof value === 'number') into.add(String(value))
}

/** The key of a query, short enough for a line. */
const nameOf = ({ key }: LiveRead): string => (key.length > 100 ? `${key.slice(0, 100)}…` : key)

/** Notes the row if the tab has heard of it and the read names it, by the same rule as the tab. */
function noteTold({ heard, circles }: InspectWindow, pair: Pair, row: Row): void {
  const {
    table: { word },
    id,
  } = row
  const parts = pair.answer.read.live.filter(
    (part) =>
      tableOf(part) === word && (typeof part === 'string' || isThrough(part) || id === undefined || part[1] === id),
  )
  const messages = heard.filter(
    (one) => one.word === word && (one.ids === undefined || id === undefined || one.ids.includes(id)),
  )
  const message = messages.find(({ circle }) =>
    parts.some((part) => isHeardThrough(part, { circle, isIn: (own) => circles.has(own) })),
  )
  if (message !== undefined) {
    pair.told.add(row)
    pair.heardAt ??= message.at
  } else if (parts.length > 0 && messages.length > 0) {
    pair.astray.set(row, new Set(messages.map(({ circle }) => circle)))
  }
}

/** `undefined`: the portal has no live messages, or its stand was not built by `defineTestStack`. */
export async function openProof(stack: Pick<TestStack, 'host' | 'previewEnv'>) {
  const askServer = async (): Promise<Reads | undefined> => {
    const response = await fetch(`${stack.host}${READS_PATH}`)
    const isOurs = response.ok && response.headers.get('content-type')?.includes('json') === true
    return isOurs ? ((await response.json()) as Reads) : undefined
  }
  if ((await askServer().catch(() => undefined)) === undefined) return undefined
  const { default: postgres } = await import('postgres')
  /* A turn and a standing change keep three connections of their own. */
  const sql = postgres(stack.previewEnv().POSTGRES_URL!, { max: 6, onnotice: () => {} })
  const tables = await readTables(sql)
  const rows = createRows(sql)
  const excused = excusedTables(checkout(process.cwd()))
  const report: LiveReport = { seen: [], troubles: new Set(), notes: new Set() }
  /* A read of the menu is on every page: once for each role is enough. */
  const proven = new Set<string>()

  /** Reads the query again by itself: whatever is requested meanwhile is its own. `undefined`: it could not be had so. */
  async function ask(window: InspectWindow, read: LiveRead): Promise<Answer | undefined> {
    const responses: Response[] = []
    const take = (response: Response): void => {
      if (response.headers()[ROUTE_HEADER] !== undefined) responses.push(response)
    }
    window.page.on('response', take)
    const isAlone = await until(async () => {
      responses.length = 0
      return window.call('rereadAlone', read.hash)
    }, ALONE_MS)
    await until(window.isQuiet, QUIET_MS)
    window.page.off('response', take)
    if (!isAlone) {
      const why = `не перечитать отдельно от других чтений за ${ALONE_MS / 1000} с`
      report.troubles.add(`живые данные: ${nameOf(read)} ${why} — не проверено`)
      return undefined
    }
    const shown = new Set<string>()
    const { request } = window.page.context()
    for (const response of responses) collect(await wholeAnswer(response, request).catch(() => undefined), shown)
    return {
      read,
      routes: new Set(responses.map((response) => response.headers()[ROUTE_HEADER]!)),
      urls: new Set(responses.map((response) => response.url())),
      shown,
    }
  }

  async function madeOf({ routes }: Pick<Answer, 'routes'>, asked: Reads) {
    const words = new Map<string, string>()
    const unheard = new Map<string, string>()
    let isKnown = true
    for (const route of routes) {
      const by = (through: string | undefined): string =>
        `${route}${through === undefined ? '' : `, функция ${through}`}`
      for (const text of asked[route] ?? []) {
        const { words: found, unwatched, notes } = await tables.madeOf(text)
        for (const note of notes) report.notes.add(`${route}: ${note}`)
        if (notes.length > 0) isKnown = false
        for (const [word, through] of found) if (tables.watched.has(word)) words.set(word, by(through))
        for (const [name, through] of unwatched) if (excused.has(name)) unheard.set(name, by(through))
      }
    }
    return { words, unheard, isKnown }
  }

  /** The tables the server has read against what the query names; answers with the named that are not read. */
  async function compare(window: InspectWindow, page: string, answer: Answer, asked: Reads): Promise<string[]> {
    const { read, routes } = answer
    const named = new Set(read.live.map(tableOf))
    const { words, unheard, isKnown } = await madeOf(answer, asked)
    let missing = [...words.keys()].filter((word) => !named.has(word))
    let silent = [...unheard.keys()]
    if (missing.length > 0 || silent.length > 0) {
      /* A read of somebody else at the same moment does not come twice. */
      const again = await ask(window, read)
      if (again?.routes.size === 0)
        report.troubles.add(`живые данные: ${nameOf(read)} во второй раз не дошло до /api — не проверено`)
      const own = await madeOf({ routes: routes.intersection(again?.routes ?? new Set()) }, asked)
      missing = missing.filter((word) => own.words.has(word))
      silent = silent.filter((name) => own.unheard.has(name))
    }
    for (const name of silent) {
      const why = `её читает ${unheard.get(name)!}, а в defineTables о ней «${excused.get(name)!}»`
      const what = `${why}: изменится — страница не узнает; нужен watch`
      const key = `${name} ← ${nameOf(read)}`
      report.seen.push({ page, finding: ofRequest('живая страница читает таблицу без сообщений', key, what) })
    }
    for (const word of missing) {
      const what = `её читает ${words.get(word)!}: изменится — страница не узнает; впишите в meta.live`
      report.seen.push({ page, finding: ofRequest('таблица не названа в live', `${word} ← ${nameOf(read)}`, what) })
    }
    if (words.size === 0 || !isKnown) return []
    const idle = [...named].filter((word) => tables.watched.has(word) && !words.has(word))
    for (const word of idle) {
      report.notes.add(`${nameOf(read)}: названа ${word}, а ответ её не читает — лишние перечитывания`)
    }
    return idle
  }

  /**
   * Has the tab got all that has been told so far? A mark is told after it and over the same connection, so it comes last. `false`: it
   * cannot be known, and the report says so.
   */
  async function hasAll(window: InspectWindow): Promise<boolean> {
    const mark = `nuxt_stack_mark_${crypto.randomUUID()}`
    if (!(await rows.isTold(await rows.mark(mark)))) {
      report.troubles.add(UNTOLD)
      return false
    }
    if (!(await until(() => window.heard.some(({ word }) => word === mark), HEARD_MS))) {
      report.troubles.add(`живые данные: за ${HEARD_MS / 1000} с вкладка не получила сообщения сервера — не проверено`)
      return false
    }
    if (window.heard.some(({ word }) => word === '@resync') || !window.isConnected()) {
      report.troubles.add('живые данные: связь вкладки оборвалась во время проверки')
      return false
    }
    return true
  }

  /** Touches the rows; then `heard` has all that was told of it and nothing older. `false`: it cannot be judged. */
  async function touch(window: InspectWindow, groups: readonly (readonly Row[])[]): Promise<boolean> {
    window.heard.length = 0
    const { tx, refused } = await rows.touch(groups)
    for (const { word } of refused) report.notes.add(`${word}: ни один столбец не дал себя изменить, проверить нечем`)
    if (tx === undefined) return true
    /* The mark must go with a later pass than the rows: within one pass nothing says which is told first. */
    if (!(await rows.isTold(tx))) {
      report.troubles.add(UNTOLD)
      return false
    }
    return hasAll(window)
  }

  async function hear(window: InspectWindow, pairs: readonly Pair[]): Promise<boolean> {
    const groups = [...Map.groupBy(pairs, ({ table }) => table).values()].map((same) => [
      ...new Map(same.flatMap(({ rows: own }) => own.map((row) => [JSON.stringify(row.json), row] as const))).values(),
    ])
    if (!(await touch(window, groups))) return false
    for (const pair of pairs) for (const row of pair.rows) noteTold(window, pair, row)
    /* A message that names no rows says nothing of which of them was heard: a row of each such table at a time. */
    const unnamed = new Set(window.heard.filter(({ ids }) => ids === undefined).map(({ word }) => word))
    const vague = pairs.filter(({ table, rows: own }) => unnamed.has(table.word) && own.length > 1)
    for (const pair of vague) {
      pair.told.clear()
      pair.astray.clear()
      pair.asked = pair.rows.slice(0, SINGLE_ROWS)
    }
    const queues = Array.from(
      Map.groupBy(vague, ({ table }) => table).values(),
      (same) => new Map(same.flatMap(({ asked }) => asked.map((row) => [JSON.stringify(row.json), row] as const))),
    )
    while (queues.some(({ size }) => size > 0)) {
      const turns = queues.flatMap((queue) => {
        const [first] = queue
        if (first) queue.delete(first[0])
        return first ? [first] : []
      })
      const single = turns.map(([, row]) => [row])
      if (!(await touch(window, single))) return false
      for (const [key, { table }] of turns) {
        for (const pair of vague.filter((one) => one.table === table)) {
          const row = pair.asked.find(({ json }) => JSON.stringify(json) === key)
          if (row) noteTold(window, pair, row)
        }
      }
    }
    return true
  }

  /** Rows the tab has not heard of: does the person see them? */
  async function doubt(window: InspectWindow, page: string, pair: Pair): Promise<void> {
    const { answer, table, asked, told, isShown } = pair
    const silent = asked.filter((row) => !told.has(row)).slice(0, SILENT_ROWS)
    if (silent.length === 0) return
    const { request } = window.page.context()
    const answers = (): Promise<string[]> =>
      Promise.all(
        Array.from(answer.urls, async (url) => {
          /* As a tab reads after a message: a pod that keeps rows in its memory has heard of the change by then. */
          const response = await request.get(url, { headers: { [REREAD_HEADER]: '1' } })
          if (!response.ok()) throw new Error(`${new URL(url).pathname} ответил ${response.status()} — не проверено`)
          return response.text()
        }),
      )
    const still = await readStill(answers)
    if (still.isBlind) {
      report.notes.add(`${nameOf(answer.read)}: ответ сам по себе каждый раз другой, о ${table.word} не судим`)
      return
    }
    for (const row of silent) {
      let where = ''
      const { by, tx } = await rows.show(row, answer.shown, async () => {
        const at = still.changedIn(await answers())
        where = [...answer.urls][at] ?? ''
        return at !== -1
      })
      /* The mark of the next one must be told after this. */
      if (tx !== undefined && !(await rows.isTold(tx))) report.troubles.add(UNTOLD)
      if (!by) continue
      const which = `${table.word}${row.id === undefined ? '' : ` ${row.id}`}, ${by.what}`
      const url = new URL(where)
      const through = pair.astray.get(row)
      const named = answer.read.live.filter((part) => tableOf(part) === table.word).flatMap(circlesOf)
      const why = through
        ? `но сказали о ней через ${[...through].join(', ')}, а в live назван ${named.join(', ')}`
        : 'а вкладке не сказали'
      const what = `изменилась строка ${which}: ответ ${url.pathname}${url.search} уже другой, ${why}`
      const key = `${table.word} ← ${nameOf(answer.read)}`
      report.seen.push({ page, finding: ofRequest('страница не узнаёт об изменении', key, what) })
      return
    }
    if (told.size === 0) {
      const why = isShown ? 'тронутых строк' : 'строк, взятых наугад,'
      report.notes.add(
        `${nameOf(answer.read)}: ни одной из ${why} ${table.word} в ответе не видно, говорить о них и не надо`,
      )
    }
  }

  async function provePage(window: InspectWindow, { page }: Address, role: string): Promise<void> {
    const isNew = ({ key }: LiveRead): boolean => {
      const id = ofRequest('', `${role} ${key}`).kind
      if (proven.has(id)) return false
      proven.add(id)
      return true
    }
    const reads = (await window.call('liveReads')).filter(isNew)
    if (reads.length === 0) return
    const answers: Answer[] = []
    for (const read of reads) {
      const answer = await ask(window, read)
      if (answer === undefined) continue
      if (answer.routes.size > 0) answers.push(answer)
      else report.notes.add(`${nameOf(read)}: чтение не дошло до /api, из чего ответ — неизвестно`)
    }
    const asked = await askServer()
    if (asked === undefined) throw new Error('сервер стенда не говорит, что он читал из базы, — не проверено')

    const named: { answer: Answer; table: Table | undefined }[] = []
    for (const answer of answers) {
      const idle = await compare(window, page, answer, asked)
      const words = new Set(answer.read.live.map(tableOf)).difference(new Set(idle))
      named.push(...Array.from(words, (word) => ({ answer, table: tables.watched.get(word) })))
    }
    for (const { read } of answers) {
      for (const part of read.live) {
        for (const circle of circlesOf(part)) {
          if (window.circles.has(circle)) continue
          const why = `назван круг ${circle}, а человек не в нём — перечитывается от любой строки ${tableOf(part)}`
          report.notes.add(`${nameOf(read)}: ${why}`)
        }
      }
    }
    if (named.length === 0) return

    /* The rows are read in the turn that changes them: nobody else's change stands then. */
    await rows.inTurn(async () => {
      const pairs = (
        await Promise.all(
          named.map(async ({ answer, table }): Promise<Pair[]> => {
            if (!table) return []
            const found = await rows.find(table, answer.shown)
            if (found.rows.length > 0)
              return [{ answer, table, ...found, asked: found.rows, told: new Set(), astray: new Map() }]
            report.notes.add(`${table.word}: на стенде нет ни одной строки, проверить нечем`)
            return []
          }),
        )
      ).flat()
      /* What was told before this turn has arrived: the reads it caused are not reads of what follows. */
      if (pairs.length === 0 || !(await hasAll(window))) return
      window.caused.length = 0
      if (!(await hear(window, pairs))) return
      /* A query that has heard either knows its data are old and reads in its time, or has read because of a message since. A read for
         any other reason (its own, a return to the tab, a restored connection) says nothing of that. */
      const deaf = async (): Promise<LiveRead[]> =>
        (await window.call('liveReads')).filter(
          ({ hash, isMarked }) =>
            !isMarked &&
            pairs.some(
              ({ answer, heardAt }) =>
                answer.read.hash === hash &&
                heardAt !== undefined &&
                !window.caused.some(({ url, at }) => at > heardAt && answer.urls.has(url)),
            ),
        )
      await until(async () => (await deaf()).length === 0, READ_MS)
      for (const read of await deaf()) {
        report.seen.push({ page, finding: ofRequest('страница услышала, но не перечитала', nameOf(read)) })
      }
      for (const pair of pairs) await doubt(window, page, pair)
    })
  }

  return {
    report,
    async walk({ role, addresses, open, pool, deadline }: LiveWalk): Promise<void> {
      const queue = [...addresses]
      let isListening = false
      async function tab(): Promise<void> {
        const window = await open()
        let isOpen = false
        for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
          const { page, path } = next
          if (Date.now() > deadline) {
            report.troubles.add('живые данные: срок обхода вышел')
            break
          }
          try {
            await within(
              limits.stepMs,
              (async () => {
                /* As a person goes from page to page: the connection stays. */
                let isCalm: boolean
                if (isOpen) {
                  await window.call('push', path)
                  isCalm = await window.ready()
                } else isCalm = await window.open(path)
                isOpen = true
                /* Gives up on a slow page after a while, and one whose reads have not appeared would pass as one that has none. */
                if (!isCalm && !(await until(window.isQuiet, CONNECT_MS)))
                  report.troubles.add(`${page}, живые данные: страница всё ещё грузится — не все её чтения проверены`)
                if (window.path() !== path) return
                isListening ||= await window.call('isListening')
                if (!isListening || (await window.call('liveReads')).length === 0) return
                if (!(await until(window.isConnected, CONNECT_MS)))
                  throw new Error('вкладка не подключилась к живым сообщениям')
                await provePage(window, next, role)
              })(),
            )
          } catch (error) {
            report.troubles.add(
              `${page}, живые данные: ${error instanceof Error ? error.message.split('\n')[0]! : String(error)}`,
            )
            isOpen = false
          }
        }
        await within(limits.closeMs, window.close()).catch(() => {})
      }
      await Promise.all(Array.from({ length: Math.min(pool, addresses.length) }, tab))
      if (!isListening && addresses.length > 0) {
        const what = '`stack.realtime` включён, а `provideRealtime` не вызван ни на одной странице'
        report.seen.push({
          page: addresses[0]!.page,
          finding: ofRequest('вкладка не слушает живые сообщения', 'provideRealtime', what),
        })
      }
    },
    /** A walk past its deadline may still be at work: what stands is put back first. */
    async close(): Promise<void> {
      try {
        await rows.close()
      } finally {
        await sql.end({ timeout: 1 })
      }
    },
  }
}
