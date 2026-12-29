/* THE PROOF THAT A PAGE IS LIVE. The guards hold what is declared; here it is checked that the declared is true:
   - the tables the server has asked for an answer are the tables its query names;
   - none of them is a table the project has said nobody hears of;
   - a changed row of each of them reaches the tab. Most rows only flicker, changed and put back in one transaction: every trigger tells
     of them, and nobody can see a difference. A row the tab has not heard of may be none of the person's business, so the server itself is
     asked: the row is changed for a moment, and another answer to the same read means the person sees it and was not told.
   A busy machine is slow at all of this, so no time that has passed is an answer: «the tab has not heard» is said after a later message
   has reached it, and what could not be judged is a failure of the walk.
   The row may be a right of the person himself. Then he is nobody while it stands: his tabs open no pages meanwhile, a refusal is an answer
   like any other, and a page that has gone elsewhere because of it is opened again. */

import type { Cookie, Response } from '@playwright/test'

import { type Days, textOf } from '../../../realtime/days.ts'
import { STATE_HEADER } from '../../../realtime/headers.ts'
import { REREAD_HEADER } from '../../../realtime/protocol.ts'
import { circlesOf, isConcernedBy, isNarrow, isThroughOwn, tableOf, type Way } from '../../../realtime/through.ts'
import { checkout } from '../../guards/checkout.ts'
import { excusedTables } from '../../guards/live-tables.ts'
import { sessionAddress } from '../../stack/database.ts'
import type { TestStack } from '../../stack/index.ts'
import { type Reads, READS_PATH, ROUTE_HEADER } from '../../stack/reads.ts'
import type { Address } from '../addresses.ts'
import type { Finding, LiveRead } from '../browser/api.ts'
import { ofRequest } from '../steps/finding.ts'
import { type Allowance, allowance, limits, until, within } from '../wait.ts'
import { CLOSED, type InspectWindow, isAt, RENEWED } from '../window.ts'
import { readStill } from './answers.ts'
import { createRows, nameOfRow, type Row } from './rows.ts'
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
/* So many reads caused by messages while nobody changes anything: what was told before may still cause one, and a second that repeats it. */
const ITSELF = 3
const UNTOLD = 'сервер стенда не рассказывает об изменениях таблиц, смотрите его журнал'
const CUT = 'связь вкладки оборвалась во время проверки'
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
  /** Tables the query names and its own request writes to: through which route. */
  written: Map<string, string>
}
interface Pair {
  answer: Answer
  table: Table
  rows: readonly Row[]
  isShown: boolean
  /** Those of them that were touched so that it can be said which the tab was told of. */
  asked: readonly Row[]
  /** Rows the tab was told of, so that it concerns the query. */
  told: Set<Row>
  /** Rows the tab was told of, but through circles or of days that are not those the query names. */
  astray: Map<Row, readonly Way[]>
  /** When it heard of the first of them, in the order of the window. */
  heardAt?: number
}

/** What is known of a page before its rows are touched. */
interface Look {
  answers: readonly Answer[]
  named: readonly { answer: Answer; table: Table | undefined }[]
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

/** Notes the row if the tab has heard of it and the read names it, by the same rule as the tab. `days`: of the rows by themselves. Another row may
 *  have brought the message to the page, and this one would not have. */
function noteTold({ heard, circles }: InspectWindow, pair: Pair, row: Row, days?: ReadonlyMap<string, Days>): void {
  const {
    table: { word },
    id,
  } = row
  const parts = pair.answer.read.live.filter(
    (part) =>
      tableOf(part) === word && (typeof part === 'string' || isNarrow(part) || id === undefined || part[1] === id),
  )
  const ways = heard
    .filter((one) => one.word === word && (one.ids === undefined || id === undefined || one.ids.includes(id)))
    .map(({ circle, days: all, at }) => ({
      circle,
      isIn: (own: Way['circle']) => circles.has(own),
      days: all && (days?.get(nameOfRow(row.table, id)) ?? all),
      at,
    }))
  const way = ways.find((one) => parts.some((part) => isConcernedBy(part, one)))
  if (way !== undefined) {
    pair.told.add(row)
    pair.heardAt ??= way.at
  } else if (parts.length > 0 && ways.length > 0) pair.astray.set(row, ways)
}

const daysText = (days: Days): string =>
  Array.from({ length: days.length / 2 }, (_, at) =>
    [...new Set(days.slice(2 * at, 2 * at + 2))].map((day) => textOf(day)).join('…'),
  ).join(', ')

/** Why the query passes by what the tab has heard. */
function whyAstray(ways: readonly Way[], parts: LiveRead['live']): string {
  const own = ways.filter((way) => parts.some((part) => isThroughOwn(part, way)))
  if (own.length === 0) {
    const through = new Set(ways.map(({ circle }) => circle))
    return `но сказали о ней через ${[...through].join(', ')}, а в live назван ${parts.flatMap(circlesOf).join(', ')}`
  }
  const told = new Set(own.map(({ days = [] }) => daysText(days)))
  const named = parts.flatMap((part) => (isNarrow(part) && part.days ? [part.days.join('…')] : []))
  return `но сказали, что она на ${[...told].join(', ')}, а в live названы дни ${named.join(', ')}`
}

const wordsOf = (error: unknown): string => (error instanceof Error ? error.message.split('\n')[0]! : String(error))

/** `undefined`: the portal has no live messages, or its stand was not built by `defineTestStack`. */
export async function openProof(stack: Pick<TestStack, 'host' | 'previewEnv'>) {
  const askServer = async (): Promise<Reads | undefined> => {
    const response = await fetch(`${stack.host}${READS_PATH}`)
    const isOurs = response.ok && response.headers.get('content-type')?.includes('json') === true
    return isOurs ? ((await response.json()) as Reads) : undefined
  }
  if ((await askServer().catch(() => undefined)) === undefined) return undefined
  const { default: postgres } = await import('postgres')
  /* The locks and settings of the proof are a session's: a pooler between would lose them. */
  const address = await sessionAddress(stack.previewEnv().POSTGRES_URL!)
  /* A turn and a standing change keep four connections of their own, and each of the other tabs that opens a page one. */
  const sql = postgres(address, { max: 10, onnotice: () => {} })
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
      written: new Map(),
    }
  }

  async function madeOf({ routes }: Pick<Answer, 'routes'>, asked: Reads) {
    const words = new Map<string, string>()
    const unheard = new Map<string, string>()
    const written = new Map<string, string>()
    let isKnown = true
    for (const route of routes) {
      const by = (through: string | undefined): string =>
        `${route}${through === undefined ? '' : `, функция ${through}`}`
      for (const text of asked[route] ?? []) {
        const { words: found, unwatched, written: changed, notes } = await tables.madeOf(text)
        for (const word of changed) written.set(word, route)
        for (const note of notes) report.notes.add(`${route}: ${note}`)
        if (notes.length > 0) isKnown = false
        for (const [word, through] of found) if (tables.watched.has(word)) words.set(word, by(through))
        for (const [name, through] of unwatched) if (excused.has(name)) unheard.set(name, by(through))
      }
    }
    return { words, unheard, written, isKnown }
  }

  /** The tables the server has read against what the query names; answers with the named that are not read. */
  async function compare(window: InspectWindow, page: string, answer: Answer, asked: Reads): Promise<string[]> {
    const { read, routes } = answer
    const named = new Set(read.live.map(tableOf))
    const { words, unheard, written, isKnown } = await madeOf(answer, asked)
    for (const [word, route] of written) if (named.has(word)) answer.written.set(word, route)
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
      const what = `её читает ${words.get(word)!}: изменится — страница не узнает; впишите в live`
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
   * Has the tab got all that has been told so far? A mark is told after it and over the same connection, so it comes last. `false`: the
   * server has closed the connection for a new pass, and what was told until the tab was back it has not heard. Throws when it cannot be
   * known.
   */
  async function hasAll(window: InspectWindow): Promise<boolean> {
    const mark = `nuxt_stack_mark_${crypto.randomUUID()}`
    const has = (one: string): boolean => window.heard.some(({ word }) => word === one)
    if (!(await rows.isTold(await rows.mark(mark)))) throw new Error(UNTOLD)
    if (!(await until(() => has(mark) || !window.isConnected() || has(CLOSED), HEARD_MS)))
      throw new Error(`за ${HEARD_MS / 1000} с вкладка не получила сообщения сервера — не проверено`)
    if (has(CLOSED)) return false
    if (has('@resync') || !window.isConnected()) throw new Error(CUT)
    return true
  }

  /** Waits for a tab whose connection was closed for a new pass. */
  async function isBack(window: InspectWindow): Promise<void> {
    if (!(await until(window.isConnected, CONNECT_MS))) throw new Error(CUT)
    /* It joins the open record again and reads all it shows. */
    await window.ready()
  }

  /** Touches the rows; then `heard` has what was told of it and nothing older. `false`: only a part of it, as in `hasAll`. */
  async function touch(
    window: InspectWindow,
    groups: readonly (readonly Row[])[],
  ): Promise<{ isWhole: boolean; days: ReadonlyMap<string, Days> }> {
    window.heard.length = 0
    const { tx, days, refused } = await rows.touch(groups)
    for (const { word } of refused) report.notes.add(`${word}: ни один столбец не дал себя изменить, проверить нечем`)
    if (tx === undefined) return { isWhole: true, days }
    /* The mark must go with a later pass than the rows: within one pass nothing says which is told first. */
    if (!(await rows.isTold(tx))) throw new Error(UNTOLD)
    const isWhole = await hasAll(window)
    if (!isWhole) await isBack(window)
    return { isWhole, days }
  }

  /** `note` looks at what was heard. The groups are touched together, and each by itself when a right among them has closed the connection. */
  async function tell(
    window: InspectWindow,
    groups: readonly (readonly Row[])[],
    note: (days: ReadonlyMap<string, Days>) => void,
  ): Promise<void> {
    const { isWhole, days } = await touch(window, groups)
    note(days)
    if (isWhole || groups.length === 1) return
    for (const group of groups) await tell(window, [group], note)
  }

  async function hear(window: InspectWindow, pairs: readonly Pair[]): Promise<void> {
    const groups = [...Map.groupBy(pairs, ({ table }) => table).values()].map((same) => [
      ...new Map(same.flatMap(({ rows: own }) => own.map((row) => [JSON.stringify(row.json), row] as const))).values(),
    ])
    const unnamed = new Set<string>()
    await tell(window, groups, (days) => {
      for (const pair of pairs) for (const row of pair.rows) noteTold(window, pair, row, days)
      for (const { word, ids } of window.heard) if (ids === undefined) unnamed.add(word)
    })
    /* A message that names no rows says nothing of which of them was heard: a row of each such table at a time. */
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
      await tell(window, single, () => {
        for (const [key, { table }] of turns) {
          for (const pair of vague.filter((one) => one.table === table)) {
            const row = pair.asked.find(({ json }) => JSON.stringify(json) === key)
            if (row) noteTold(window, pair, row)
          }
        }
      })
    }
  }

  /** Rows the tab has not heard of: does the person see them? `refused`: he was nobody for a moment. */
  async function doubt(
    window: InspectWindow,
    {
      page,
      pair,
      refused,
      openAgain,
    }: { page: string; pair: Pair; refused: () => void; openAgain: () => Promise<void> },
  ): Promise<void> {
    const { answer, table, asked, told, isShown } = pair
    const silent = asked.filter((row) => !told.has(row)).slice(0, SILENT_ROWS)
    const { request } = window.page.context()
    const refusals = new Map<string, number>()
    const answers = (isStanding: boolean): Promise<string[]> =>
      Promise.all(
        Array.from(answer.urls, async (url) => {
          /* As a tab reads after a message: a pod that keeps rows in its memory has heard of the change by then. */
          const response = await request.get(url, { headers: { [REREAD_HEADER]: '1' } })
          const status = response.status()
          if (isStanding && (status === 401 || status === 403)) {
            refused()
            refusals.set(url, status)
            return `HTTP ${status}`
          }
          if (!response.ok()) throw new Error(`${new URL(url).pathname} ответил ${status} — не проверено`)
          return response.text()
        }),
      )
    const still = await readStill(() => answers(false))
    if (still.isBlind) {
      report.notes.add(`${nameOf(answer.read)}: ответ сам по себе каждый раз другой, о ${table.word} не судим`)
      return
    }
    for (const row of silent) {
      let where = ''
      if (!window.isConnected()) await openAgain()
      window.heard.length = 0
      const { by, tx } = await rows.show(row, answer.shown, async () => {
        const at = still.changedIn(await answers(true))
        where = [...answer.urls][at] ?? ''
        return at !== -1
      })
      /* The mark of the next one must be told after this. */
      if (tx !== undefined && !(await rows.isTold(tx))) throw new Error(UNTOLD)
      if (!by) continue
      const refusal = refusals.get(where)
      await hasAll(window).catch((error: unknown) => {
        if (refusal === undefined || window.isConnected()) throw error
        const why = 'вкладка ушла со страницы раньше, чем ей могли об этом сказать'
        throw new Error(`без строки ${row.id ?? ''} человек получает ${refusal}, и ${why} — не проверено`)
      })
      /* What the project does by itself when a right changes: `realtime.move` or `realtime.end`. */
      if (window.heard.some(({ word }) => word === RENEWED)) told.add(row)
      else noteTold(window, pair, row)
      if (told.has(row)) continue
      const which = `${table.word}${row.id === undefined ? '' : ` ${row.id}`}, ${by.what}`
      const url = new URL(where)
      const ways = pair.astray.get(row)
      const parts = answer.read.live.filter((part) => tableOf(part) === table.word)
      const why = ways ? whyAstray(ways, parts) : 'а вкладке не сказали'
      const other = refusal === undefined ? 'уже другой' : `уже ${refusal}`
      const what = `изменилась строка ${which}: ответ ${url.pathname}${url.search} ${other}, ${why}`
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

  /** What the page reads, what the server has asked for it, and what it says of that. */
  async function look(window: InspectWindow, page: string, role: string): Promise<Look | undefined> {
    /* Two lists of one address may name different tables. */
    const isNew = ({ key, live }: LiveRead): boolean => {
      const id = ofRequest('', `${role} ${key} ${JSON.stringify(live)}`).kind
      if (proven.has(id)) return false
      proven.add(id)
      return true
    }
    const reads = (await window.call('liveReads')).filter(isNew)
    if (reads.length === 0) return undefined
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
    return named.length === 0 ? undefined : { answers, named }
  }

  /** A `GET` that writes a table its query names: read, changed, told, read again. A write that changes nothing, or only what is noise, does not
   *  do it, so what the tab does is what counts. */
  async function wakes(window: InspectWindow, page: string, { read, urls, written }: Answer): Promise<void> {
    if (written.size === 0) return
    window.heard.length = 0
    await until(() => window.call('rereadAlone', read.hash), READ_MS)
    /* What this read has written was told before the mark, if it is told at all. */
    if ((await hasAll(window)) && !window.heard.some(({ word }) => written.has(word))) return
    window.caused.length = 0
    const own = (): number => window.caused.filter(({ url }) => urls.has(url)).length
    if (!(await until(() => own() >= ITSELF, READ_MS))) return
    for (const [word, route] of written) {
      const what = `в неё пишет сам ${route}: прочитали, изменилась, читаем снова, и так без конца; уберите запись из GET`
      report.seen.push({ page, finding: ofRequest('страница будит сама себя', `${word} ← ${nameOf(read)}`, what) })
    }
  }

  /** `cookies`: those the tab has come with. */
  async function proveRows(
    window: InspectWindow,
    { page, path }: Address,
    { answers, named }: Look,
    cookies: readonly Cookie[],
    time: Allowance,
  ): Promise<void> {
    const isWhole = async (): Promise<boolean> => {
      if (!isAt(window, path) || !window.isConnected()) return false
      const here = new Set((await window.call('liveReads').catch(() => [])).map(({ hash }) => hash))
      return answers.every(({ read }) => here.has(read.hash))
    }
    async function openAgain(): Promise<void> {
      await window.page.context().addCookies(cookies)
      await window.open(path)
      if (!(await until(window.isConnected, CONNECT_MS)) || !isAt(window, path))
        throw new Error('страница не открылась снова, когда права вернулись, — не проверено')
    }

    /* The rows are read in the turn that changes them: nobody else's change stands then. */
    await rows.inTurn(async () => {
      /* While it waited, a right of the person may have stood changed. */
      if (!(await isWhole())) await openAgain()
      for (const answer of answers) await wakes(window, page, answer)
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
      if (pairs.length === 0) return
      /* What was told before this turn has arrived: the reads it caused are not reads of what follows. */
      window.heard.length = 0
      if (!(await hasAll(window))) await isBack(window)
      window.caused.length = 0
      await hear(window, pairs)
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
      const doubtful = pairs.filter(({ asked, told }) => asked.some((row) => !told.has(row)))
      if (doubtful.length === 0) return
      await rows.alone(async () => {
        for (const pair of doubtful) {
          let isRefused = false
          try {
            await doubt(window, { page, pair, refused: () => (isRefused = true), openAgain })
          } catch (error) {
            /* The time of the page is up: what fails from then on says nothing of the table. */
            time.signal.throwIfAborted()
            const which = `${nameOf(pair.answer.read)}, таблица ${pair.table.word}`
            report.troubles.add(`${page}, живые данные: ${which}: ${wordsOf(error)}`)
          }
          if (isRefused || !(await isWhole())) await openAgain()
        }
      })
    }, time)
  }

  return {
    report,
    async walk({ role, addresses, open, pool, deadline }: LiveWalk): Promise<void> {
      const queue = [...addresses]
      let isListening = false
      const shut = (window: InspectWindow): Promise<void> => within(limits.closeMs, window.close()).catch(() => {})
      /* Silence is never the answer: a page that is not proven is named. */
      function leftOut(page: string, why: string): undefined {
        const whose = role === '' ? '' : `, роль ${role}`
        report.notes.add(`живые данные: не проверено ${page}${whose}: ${why}`)
      }
      async function tab(): Promise<void> {
        let window = await open()
        const cookies = await window.page.context().cookies()
        /** Where the last page was left; `undefined`: the next one is opened from nothing. */
        let last: string | undefined
        /* A right that stood changed since may have led the tab elsewhere. */
        const isThere = async (): Promise<boolean> =>
          last !== undefined &&
          isAt(window, last) &&
          (!isListening || window.isConnected()) &&
          (await window.call('crash')) === undefined
        async function visit({ page, path }: Address): Promise<Look | undefined> {
          /* As a person goes from page to page: the connection stays. */
          let isCalm: boolean
          if (await isThere()) {
            /* Turned away by the gate of the page: nothing to prove here, as on a page one is led away from. */
            if (!(await window.call('push', path))) return leftOut(page, 'маршрут сюда не пускает')
            isCalm = await window.ready()
          } else {
            await window.page.context().addCookies(cookies)
            isCalm = await window.open(path)
          }
          /* Gives up on a slow page after a while, and one whose reads have not appeared would pass as one that has none. */
          if (!isCalm && !(await until(window.isQuiet, CONNECT_MS)))
            report.troubles.add(`${page}, живые данные: страница всё ещё грузится — не все её чтения проверены`)
          last = window.path()
          if (!isAt(window, path)) return leftOut(page, `увело на ${last.split('?')[0]!}`)
          isListening ||= await window.call('isListening')
          if (!isListening || (await window.call('liveReads')).length === 0) return undefined
          if (!(await until(window.isConnected, CONNECT_MS)))
            throw new Error('вкладка не подключилась к живым сообщениям')
          return look(window, page, role)
        }
        for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
          const { page } = next
          if (Date.now() > deadline) {
            report.troubles.add('живые данные: срок обхода вышел')
            break
          }
          const time = allowance(limits.stepMs, deadline)
          const proving = (async () => {
            const found = await rows.inPeace(() => visit(next), time)
            /* At the address the page has come to, with its defaults in the query. */
            if (found) await proveRows(window, { ...next, path: last! }, found, cookies, time)
          })()
          try {
            await time.within(proving)
          } catch (error) {
            report.troubles.add(`${page}, живые данные: ${wordsOf(error)}`)
            last = undefined
            if (!time.signal.aborted) continue
            /* The work is still going on. Without its tab it ends at the next thing it asks of it, and only then is the next page's time. */
            await shut(window)
            await within(limits.restMs, proving).catch(() => {})
            window = await open()
          }
        }
        await shut(window)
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
