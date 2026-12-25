/* НАХОДКИ СВОДЯТСЯ К ПРИЧИНАМ, А ПРИЧИНЫ СВЕРЯЮТСЯ С ФАЙЛОМ ИЗВЕСТНЫХ. Сто строк таблицы — одна причина. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { Finding } from './browser/api.ts'

/** Кто смотрел: конец каждого e2e или обход страниц. */
export type Source = 'e2e' | 'inspect'

/** Находка и где она встретилась. */
export interface Seen extends Finding {
  /** Страница: `/orders/[id]`. */
  page: string
  /** Чем смотрели: `телефон`, `1280 px`. */
  step: string
  /** Команда, которая покажет это место снова. */
  look: string
}

export interface Cause {
  /**
   * Правило, страница и место в разметке: ни текста, ни чисел, ни id, поэтому завтра он тот же. `*` вместо страницы — у того, что узнаётся и без
   * неё: элемент с `data-testid`, меню, запрос, пара цветов.
   */
  key: string
  /** Одна фраза для человека. */
  text: string
  /** Сколько мест. */
  weight: number
  look: string
  pages: string[]
  steps: string[]
  /** Из файла известных находок: почему её не чинят. Нет — находка новая. */
  reason?: string
}

/** Итог прогона: его читает человек и тот, кто разбирает ночные прогоны. */
export interface Report {
  /** Осмотрено всё, что полагалось. Иначе отсутствие находки ничего не значит. */
  isComplete: boolean
  /** Сколько страниц осмотрено. */
  pages: number
  /** Что осмотреть не вышло и почему. */
  failures: string[]
  causes: Cause[]
  /** Записи файла известных находок, которых полный прогон не встретил. */
  stale: string[]
  /** Шаги обхода, которым не нашлось дела ни на одной странице: на портале нет, скажем, вкладок — или осмотр их не узнал. */
  untried?: string[]
}

/** Запись файла известных находок; имя записи — `key` причины, `*` в нём — любая страница. */
export interface KnownEntry {
  text: string
  /** Кто её видит: полный прогон того же рода, не встретив её, попросит запись убрать. */
  by: Source
  /** Почему это не чинят. Без причины запись не действует. */
  reason: string
}

/** Файл правят и руками: в записи может быть одна причина. */
export type Known = Record<string, Partial<KnownEntry>>

export const KNOWN_FILE = 'test/known-findings.json'
export const REPORTS = '.tmp/inspect'

const ANY_PAGE = '*'
const joined = (rule: string, page: string, kind: string): string => [rule, page, kind].join(' | ')
const keyOf = ({ rule, page, kind, isShared }: Seen): string => joined(rule, isShared ? ANY_PAGE : page, kind)
/* Запись про эту страницу или про все. */
const entryKeys = (one: Seen): string[] => [keyOf(one), joined(one.rule, ANY_PAGE, one.kind)]

/** `known` — чтобы назвать причины, по которым находку не чинят. */
export function causesOf(seen: readonly Seen[], known: Known = {}): Cause[] {
  return [...Map.groupBy(seen, keyOf)]
    .map(([key, places]) => {
      const [first] = places as [Seen]
      const byPage = Map.groupBy(places, ({ page }) => page)
      /* Одно место видно и на телефоне, и на компьютере: считаем там, где их больше. */
      const counts = [...byPage.values()].map((onPage) =>
        Math.max(...[...Map.groupBy(onPage, ({ step }) => step).values()].map(({ length }) => length)),
      )
      const { rule, where, what, look } = first
      const reason = entryKeys(first)
        .map((entry) => known[entry]?.reason?.trim())
        .find(Boolean)
      return {
        key,
        text: `${rule}: ${[where, what].filter(Boolean).join(' — ')}`,
        weight: counts.reduce((sum, count) => sum + count, 0),
        look,
        pages: [...byPage.keys()].toSorted(),
        steps: [...new Set(places.map(({ step }) => step))],
        ...(reason !== undefined && { reason }),
      }
    })
    .toSorted((a, b) => a.key.localeCompare(b.key, 'ru'))
}

export const newOf = (causes: readonly Cause[]): Cause[] => causes.filter(({ reason }) => reason === undefined)

/** Файла нет — `undefined`: находки только в отчёте. */
export function readKnown(root = process.cwd()): Known | undefined {
  const file = join(root, KNOWN_FILE)
  if (!existsSync(file)) return undefined
  try {
    const known: Known = JSON.parse(readFileSync(file, 'utf8'))
    return known
  } catch (cause) {
    throw new Error(`${KNOWN_FILE}: это не JSON`, { cause })
  }
}

/* Записи, которых полный прогон не встретил. */
function staleKeys(seen: readonly Seen[], known: Known, by: Source): string[] {
  const met = new Set(seen.flatMap(entryKeys))
  return Object.keys(known).filter((key) => known[key]!.by === by && !met.has(key))
}

export function reportOf(
  seen: readonly Seen[],
  known: Known,
  { by, ...run }: Omit<Report, 'causes' | 'stale'> & { by: Source },
): Report {
  return { ...run, causes: causesOf(seen, known), stale: run.isComplete ? staleKeys(seen, known, by) : [] }
}

/** Одна и та же разметка на стольких страницах — общий компонент: записи хватит одной на все. */
const SHARED_FROM = 3

/** Файл по итогам прогона: новое — с пустой причиной, её пишет человек; встреченное не трогается, ушедшее убирает полный прогон. */
export function updateKnown(
  seen: readonly Seen[],
  known: Known,
  { by, isComplete, root = process.cwd() }: { by: Source; isComplete: boolean; root?: string },
): void {
  const gone = new Set(isComplete ? staleKeys(seen, known, by) : [])
  const kept = Object.entries(known).filter(([key]) => !gone.has(key))
  const fresh = newOf(causesOf(seen, known)).filter(({ key }) => !(key in known))
  const everywhere = (key: string): string => key.replace(/ \| \S+ \| /u, ` | ${ANY_PAGE} | `)
  const added = [...Map.groupBy(fresh, ({ key }) => everywhere(key))].flatMap(([shared, causes]) =>
    (causes.length < SHARED_FROM ? causes : [{ ...causes[0]!, key: shared }]).map(
      ({ key, text }): [string, KnownEntry] => [key, { text, by, reason: '' }],
    ),
  )
  const entries = [...kept, ...added].toSorted(([a], [b]) => a.localeCompare(b, 'ru'))
  writeJson(join(root, KNOWN_FILE), Object.fromEntries(entries))
}

export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}
