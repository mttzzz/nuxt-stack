/* BODY FROM REFUSALS. The endpoint itself says what it is missing: a schema refusal has `issues`, the field
   path and what was expected there. A valid body is found in a few requests, and the project only has to
   write the ones that were not found. */

import { type Fields, isFields } from '../../errors/fields.ts'

export interface Answer {
  /** 0: no response arrived. */
  status: number
  /** The body together with the redirect address. */
  text: string
  /** The parsed body; `undefined` if not JSON. */
  json: unknown
  /** What the caller holds: the cookie sent and the ones the answer set. */
  cookies?: string
  /** The body is neither text nor JSON: an export, a picture. */
  isOpaque?: boolean
}

/** A body sent as it is, a form or bytes: it has no fields to learn from refusals or to swap. */
export const isRaw = (body: unknown): body is FormData | Blob | Uint8Array<ArrayBuffer> =>
  body instanceof FormData || body instanceof Blob || body instanceof Uint8Array

/** What of a request can name a record. Not bytes: their numbers would pass for ids. */
export const namedIn = (address: string, body: unknown): string =>
  isRaw(body) ? address : JSON.stringify([address, body])
type Send = (body: unknown) => Promise<Answer>
export type Path = readonly PropertyKey[]
export interface Leaf {
  path: Path
  value: unknown
}

interface Issue {
  path?: Path
  code?: string
  /** The type that is missing. */
  expected?: string
  /** All valid values. */
  values?: readonly unknown[]
  message?: string
}

/* What to substitute until the schema accepts. Strings go from plain to rarer kinds: email, URL, day,
   instant, uuid, phone, country code. */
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
/* Over a dozen probes per field and several nesting levels: a schema that needs even more
   expects a body from `bodies`. */
const MAX_ROUNDS = 60

const kindOf = (value: unknown): string => (Array.isArray(value) ? 'array' : typeof value)
const KINDS = new Map([
  ['int', 'number'],
  ['record', 'object'],
])
const SAMPLE_KINDS = new Set(SAMPLES.map(kindOf))

/** A schema refusal wherever it sits in the response: `data.issues` for `readValidatedBody`, `data.details.issues` for our own refusals. */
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

/** Finds the value as a whole: `c-1` is not part of `c-10`. */
export const tokenOf = (value: string): RegExp =>
  new RegExp(String.raw`(?<![\p{L}\d])${RegExp.escape(value)}(?![\p{L}\d])`, 'u')

/** The field name; for a list element, the list name; for `id` inside `client`, `clientId`. */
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

/** The schema found nothing invalid in the body, even if the endpoint refused. */
export const isWellFormed = ({ json }: Answer): boolean => issuesOf(json).length === 0

/** Fields absent from the body but known to the schema: it will name an invalid value, but silently drop an unknown field. */
export async function knownFields(send: Send, body: Fields, names: readonly string[]): Promise<string[]> {
  const absent = names.filter((name) => !Object.hasOwn(body, name))
  const { json } = await send({ ...Object.fromEntries(absent.map((name) => [name, {}])), ...body })
  const named = new Set(issuesOf(json).map(({ path }) => path?.[0]))
  return absent.filter((name) => named.has(name))
}

/** Fields the schema omits but the endpoint writes: without a schema, only the database reveals them.
 * `send` also returns what was written. */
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
  /* A schema that refuses extra fields has already told us its fields. */
  if (isDropped || !isWellFormed(answer)) return []
  /* One forbidden field would block the rest. */
  const found: Leaf[] = []
  for (const field of others) {
    if (isIn((await sendWith([field])).written, field)) found.push(field)
  }
  return found
}

/** The response content without `ids`. Row order does not matter: without `order by` the database returns rows as they lie. */
export const contentOf = ({ text }: Answer, ids: readonly string[] = []): string =>
  ids
    .reduce((rest, id) => rest.replaceAll(id, ''), text)
    .split(/[[\]{},]/u)
    .toSorted()
    .join()

/** Read parameters the endpoint knows. The schema is silent about unknown ones, so we look
 * at the response: with an id that matches nothing, it differs. */
export async function knownFilters(
  send: Send,
  query: Fields,
  answer: Answer,
  filters: readonly Leaf[],
): Promise<Leaf[]> {
  /* Such bytes may carry the moment they were made: equal twice in a row and different a second later. */
  if (answer.isOpaque) return []
  const content = contentOf(answer)
  const others = filters.filter(({ path }) => !Object.hasOwn(query, path[0]!))
  const answerTo = (chosen: readonly Leaf[]): Promise<Answer> =>
    send({ ...query, ...Object.fromEntries(chosen.map(({ path, value }) => [path[0], value])) })
  /* A response that is different every time leaves nothing to compare with. */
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

/** Finds a body the endpoint will accept. `valuesFor` is what to fill a field with first, `names` is which fields exist. */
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
      /* A rejection does not always name the kind of value: sometimes it holds only the field and a message. */
      const isBrief = code === undefined && expected === ''
      /* «Pass at least one field» is a rejection of the whole body. */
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
