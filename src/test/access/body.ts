/* ТЕЛО ПО ОТКАЗАМ. Чего ручке не хватает, говорит она сама: в отказе схемы есть `issues` — путь поля и что в нём ожидалось. Годное тело
   подбирается за несколько запросов, и проекту остаётся написать только те, что не подобрались. */

import { type Fields, isFields } from '../../errors/fields.ts'

export interface Answer {
  /** 0 — ответа не дождались. */
  status: number
  /** Тело вместе с адресом перенаправления. */
  text: string
  /** Разобранное тело; не JSON — `undefined`. */
  json: unknown
  /** What the caller holds: the cookie sent and the ones the answer set. */
  cookies?: string
}
type Send = (body: unknown) => Promise<Answer>
export type Path = readonly PropertyKey[]
export interface Leaf {
  path: Path
  value: unknown
}

interface Issue {
  path?: Path
  code?: string
  /** Тип, которого не хватает. */
  expected?: string
  /** Все годные значения. */
  values?: readonly unknown[]
  message?: string
}

/* Что подставлять, пока схема не согласится. Строки — от простой к редким видам: почта, адрес, день, момент, uuid, телефон, код страны. */
const SAMPLES: readonly unknown[] = [
  'Проба',
  'sample',
  'access-table@example.com',
  'https://example.com/access-table.pdf',
  '2030-01-02',
  '2030-01-02T03:04:05.000Z',
  '7c1f0f2e-5a1b-4c3d-8e9f-0a1b2c3d4e5f',
  '+375291112233',
  '291112233',
  'BY',
  1,
  1000,
  true,
  [],
  [null],
  {},
]
export const isSample = (value: unknown): boolean => SAMPLES.includes(value)
/* Больше десятка проб на поле и несколько уровней вложенности: схема, которой и этого мало, ждёт тела из `bodies`. */
const MAX_ROUNDS = 60

const kindOf = (value: unknown): string => (Array.isArray(value) ? 'array' : typeof value)
const KINDS = new Map([
  ['int', 'number'],
  ['record', 'object'],
])
const SAMPLE_KINDS = new Set(SAMPLES.map(kindOf))

/** Отказ схемы, где бы он в ответе ни лежал: `data.issues` у `readValidatedBody`, `data.details.issues` у своих отказов. */
function issuesOf(json: unknown): readonly Issue[] {
  if (!isFields(json)) return []
  if (Array.isArray(json.issues)) return json.issues
  return (
    Object.values(json)
      .map(issuesOf)
      .find((issues) => issues.length > 0) ?? []
  )
}

const valueAt = (body: unknown, path: Path): unknown =>
  path.reduce((value, key) => (isFields(value) ? Reflect.get(value, key) : undefined), body)

export function withValue(body: unknown, [key, ...rest]: Path, value: unknown): unknown {
  if (key === undefined) return value
  const copy: Fields = Object.assign(Array.isArray(body) ? [] : {}, body)
  return Object.assign(copy, { [key]: withValue(Reflect.get(copy, key), rest, value) })
}

/** Находит значение целиком: `c-1` — не часть `c-10`. */
export const tokenOf = (value: string): RegExp =>
  new RegExp(String.raw`(?<![\p{L}\d])${RegExp.escape(value)}(?![\p{L}\d])`, 'u')

/** Имя поля; у элемента списка — имя списка, у `id` внутри `client` — `clientId`. */
export function fieldOf(path: Path): string {
  const [last = '', parent] = path.filter((part) => typeof part === 'string').toReversed()
  return last === 'id' && parent !== undefined ? `${parent}Id` : last
}

export function leavesOf(value: unknown, path: Path = []): Leaf[] {
  if (!isFields(value) || Object.keys(value).length === 0) return [{ path, value }]
  return Object.entries(value).flatMap(([key, inner]) =>
    leavesOf(inner, [...path, Array.isArray(value) ? Number(key) : key]),
  )
}

/** The refusal in one line, in the schema's words if it gave any. `hide` takes secrets out before the line is cut. */
export function refusalOf({ status, text, json }: Answer, hide: (words: string) => string = (words) => words): string {
  const words = issuesOf(json).map(({ path = [], message = '' }) => `${path.join('.')}: ${message}`)
  const message = isFields(json) && typeof json.message === 'string' ? json.message : text
  return `${status} "${hide(words.join('; ') || message)
    .replaceAll(/\s+/gu, ' ')
    .slice(0, 120)}"`
}

/** Схема не нашла в теле ничего негодного, даже если ручка отказала. */
export const isWellFormed = ({ json }: Answer): boolean => issuesOf(json).length === 0

/** Поля, которых в теле нет, а схема их знает: негодное значение она назовёт, а незнакомое поле молча выбросит. */
export async function knownFields(send: Send, body: Fields, names: readonly string[]): Promise<string[]> {
  const absent = names.filter((name) => !Object.hasOwn(body, name))
  const { json } = await send({ ...Object.fromEntries(absent.map((name) => [name, {}])), ...body })
  const named = new Set(issuesOf(json).map(({ path }) => path?.[0]))
  return absent.filter((name) => named.has(name))
}

/** Поля, о которых схема промолчала, а ручка их пишет: у ручки без схемы узнать о них можно только из базы. `send` отдаёт и записанное. */
export async function writtenFields(
  send: (body: unknown) => Promise<{ answer: Answer; written: string }>,
  body: Fields,
  fields: readonly Leaf[],
): Promise<Leaf[]> {
  const others = fields.filter(({ path }) => !Object.hasOwn(body, path[0]!))
  const sendWith = (chosen: readonly Leaf[]) =>
    send({ ...body, ...Object.fromEntries(chosen.map(({ path, value }) => [path[0], value])) })
  const { answer, written } = await sendWith(others)
  const isIn = (text: string, { value }: Leaf): boolean => tokenOf(String(value)).test(text)
  const isDropped = answer.status < 400 && !others.some((field) => isIn(written, field))
  /* Схема, которая отказывает лишнему, о своих полях уже сказала. */
  if (isDropped || !isWellFormed(answer)) return []
  /* Одно запретное поле закрыло бы остальные. */
  const found: Leaf[] = []
  for (const field of others) {
    if (isIn((await sendWith([field])).written, field)) found.push(field)
  }
  return found
}

/** Содержимое ответа без `ids`. Порядок строк не важен: база без `order by` отдаёт их как лежат. */
export const contentOf = ({ text }: Answer, ids: readonly string[] = []): string =>
  ids
    .reduce((rest, id) => rest.replaceAll(id, ''), text)
    .split(/[[\]{},]/u)
    .toSorted()
    .join()

/** Параметры чтения, которые ручка знает. О незнакомых схема молчит, поэтому смотрим на ответ: с id, под которым ничего нет, он другой. */
export async function knownFilters(
  send: Send,
  query: Fields,
  answer: Answer,
  filters: readonly Leaf[],
): Promise<Leaf[]> {
  const content = contentOf(answer)
  const others = filters.filter(({ path }) => !Object.hasOwn(query, path[0]!))
  const answerTo = (chosen: readonly Leaf[]): Promise<Answer> =>
    send({ ...query, ...Object.fromEntries(chosen.map(({ path, value }) => [path[0], value])) })
  /* Ответ, который каждый раз новый, сравнивать не с чем. */
  if (contentOf(await answerTo([])) !== content || contentOf(await answerTo(others)) === content) return []
  const known: Leaf[] = []
  for (const filter of others) {
    const filtered = await answerTo([filter])
    if (filtered.status >= 400 || contentOf(filtered) === content) continue
    /* An answer that drifts by itself (an export stamped with the time) proves no filter: asked bare again, it has to be what it was. */
    if (contentOf(await answerTo([])) !== content) return []
    known.push(filter)
  }
  return known
}

/** Подбирает тело, которое ручка примет. `valuesFor` — чем заполнять поле в первую очередь, `names` — какие поля бывают. */
export async function findBody(
  send: Send,
  valuesFor: (field: string) => readonly unknown[],
  names: readonly string[],
  start: unknown,
): Promise<{ body: unknown; answer: Answer }> {
  let body = start
  const tried = new Set<string>()
  for (let round = 1; ; round += 1) {
    const answer = await send(body)
    const issues = answer.status < 400 || round === MAX_ROUNDS ? [] : issuesOf(answer.json)
    const next = new Map<string, Leaf>()
    for (const { path: at = [], code, expected = '', values = [] } of issues) {
      /* Отказ называет вид значения не всегда: бывает, что в нём только поле и слова. */
      const isBrief = code === undefined && expected === ''
      /* «Передайте хотя бы одно поле» — отказ обо всём теле. */
      const isAboutAll = at.length === 0 && (isBrief || code === 'custom')
      const path = isAboutAll && isFields(body) ? (await knownFields(send, body, names)).slice(0, 1) : at
      if (isAboutAll && path.length === 0) continue
      const isAnyKind = isBrief || code === 'invalid_union'
      const kind = KINDS.get(expected) ?? (expected || (isAnyKind ? '' : kindOf(valueAt(body, path))))
      const value = [...valuesFor(fieldOf(path)), ...values, ...SAMPLES].find(
        (candidate) =>
          (kindOf(candidate) === kind || !SAMPLE_KINDS.has(kind)) &&
          !tried.has(`${path.join('.')} ${JSON.stringify(candidate)}`),
      )
      if (value !== undefined) next.set(path.join('.'), { path, value })
    }
    if (next.size === 0) return { body, answer }
    for (const [id, { path, value }] of next) {
      tried.add(`${id} ${JSON.stringify(value)}`)
      body = withValue(body, path, value)
    }
  }
}
