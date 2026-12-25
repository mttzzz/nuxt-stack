/* RECORDS USED TO CHECK ACCESS RIGHTS: where a record stands in the address and in the body, what to replace it with and how to recognise
   someone else's in the response and in the database. The kind of record is recognised by name: `client` is `clientId`, `toClientId`,
   `clientIds` and `:id` after `/clients/` and `/my-clients/`. */
import { fieldOf, isSample, type Leaf, tokenOf } from './body.ts'

/** One record is one's own, the rest are foreign. A foreign one's label is the word the table will call it by; `foreign` is «чужая». */
export interface AccessRecords {
  own?: string
  foreign?: string
  [label: string]: string | undefined
}

export interface Foreign {
  label: string
  value: string
}
export interface Mark extends Foreign {
  token: RegExp
}

/** Whether a value can be recognised by itself: shorter ones are numbers that any answer and any row is full of. */
export const isDistinct = (id: string): boolean => id.length >= 4

const split = (name: string): string[] =>
  name
    .replaceAll(/(?<=[\p{Ll}\d])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/gu, '-')
    .toLowerCase()
    .match(/[\p{L}\d]+/gu) ?? []
const isId = (name: string): boolean => /^ids?$/u.test(split(name).at(-1) ?? '')
/* Word stem: `companies` and `company`, `statuses` and `status` are the same. */
const stemOf = (name: string): string => name.replace(/[es]+$/u, '').replace(/y$/u, 'i')
const wordsOf = (name: string): string[] =>
  split(name)
    .slice(0, isId(name) ? -1 : undefined)
    .map(stemOf)

/* The last word of a field that holds the address or the key of a file. */
const FILE_WORDS = new Set(
  split('url uri href src path image avatar photo picture logo pdf file attachment document scan').map(stemOf),
)
/* A field ending in `key` is as often a secret or a permission: it names a stored file only after a word that says so. */
const KEY = stemOf('key')
const KEY_OWNERS = new Set([...FILE_WORDS, ...split('storage object upload s3 blob').map(stemOf)])
function isFile(field: string): boolean {
  if (isId(field)) return false
  const words = wordsOf(field)
  const last = words.at(-1) ?? ''
  return last === KEY ? KEY_OWNERS.has(words.at(-2) ?? '') : FILE_WORDS.has(last)
}

const RINGS = ['9876543210', 'abcdef', 'ghijklmnopqrstuvwxyz', 'ABCDEF', 'GHIJKLMNOPQRSTUVWXYZ']

/** An id of the same kind with no record under it: the response to it is compared with the response to a foreign one. */
export function nowhere(id: string): string {
  if (/^\d{1,6}$/u.test(id)) return String(900_000_000 + Number(id))
  const turned = id.slice(-6).replaceAll(/[a-z\d]/giu, (char) => {
    const ring = RINGS.find((chars) => chars.includes(char)) ?? char
    return ring[(ring.indexOf(char) + 1) % ring.length]!
  })
  return id.slice(0, -6) + turned
}

/** A string stands for a record of one's own with nobody else's. */
export const recordsOf = (records: string | AccessRecords): AccessRecords =>
  typeof records === 'string' ? { own: records } : records

export const foreignOf = (records: AccessRecords): Foreign[] =>
  Object.entries(records).flatMap(([label, value]) =>
    label === 'own' || value === undefined || value === records.own ? [] : [{ label, value }],
  )

/** `more` — records named for single endpoints: they have to be in the database and are searched for, but no name finds them. */
export function createRecords(
  described: Readonly<Record<string, string | AccessRecords>>,
  files: AccessRecords = {},
  links: readonly string[] = [],
  more: readonly AccessRecords[] = [],
) {
  const plain = new Set(links.map((name) => split(name).join()))
  const holdsFile = (field: string): boolean => isFile(field) && !plain.has(split(field).join())
  const kinds = Object.entries(described)
    .map(([name, records]) => ({
      words: wordsOf(name),
      records: recordsOf(records),
    }))
    /* A longer name is more precise: `projectStatus` comes before `status`. */
    .toSorted((a, b) => b.words.length - a.words.length)
  const all = kinds.map(({ records }) => records)

  function find(name: string): AccessRecords | undefined {
    const words = wordsOf(name)
    return kinds.find((kind) => Bun.deepEquals(words.slice(-kind.words.length), kind.words))?.records
  }

  const marks = new Map<string, Mark>()
  for (const { label, value } of [...all, files, ...more].flatMap(foreignOf)) {
    if (!isDistinct(value) || marks.has(value)) continue
    marks.set(value, { label, value, token: tokenOf(value) })
  }

  /** What to fill the field with so that the endpoint accepts one's own record. */
  function ownOf(field: string): readonly unknown[] {
    const { own } = (holdsFile(field) ? files : find(field)) ?? {}
    if (own === undefined) return []
    const number = Number(own)
    return [own, [own], ...(Number.isNaN(number) ? [] : [number, [number]])]
  }

  return {
    /** The foreign values searched for in responses and in the database. */
    marks: [...marks.values()],
    /** Everything that has to be in the database. */
    ids: [...all, ...more].flatMap((records) => Object.values(records).filter((id) => id !== undefined)),
    /** Own records that can be recognised: what a select is asked for to learn its kind. */
    owns: all.flatMap(({ own = '' }) => (isDistinct(own) ? [own] : [])),
    /** Records of an address parameter: `path` is the route up to it. */
    ofParameter: (path: string, name: string): AccessRecords | undefined => find(name) ?? find(path),
    ownOf,
    /** What to put into the field instead of `value`; `undefined` — it looks like an id or a file, but there is nothing to compare with. */
    foreignOf({ path, value }: Leaf): { isFile: boolean; records: Foreign[] } | undefined {
      const field = fieldOf(path)
      if (typeof value === 'boolean') return { isFile: false, records: [] }
      const isAddress = holdsFile(field)
      /* One's own record is recognised under another name too: `{ target: 'c-1' }`. */
      const known = all.find(({ own = '' }) => isDistinct(own) && own === String(value)) ?? find(field)
      const foreign = foreignOf((isAddress ? files : known) ?? {})
      if (isAddress ? files.own === undefined || foreign.length === 0 : known === undefined && isId(field))
        return undefined
      /* The schema took a sample or an empty list, but not our own record: it would refuse a foreign one for its form, and that must not
         pass for a refusal of rights. */
      const own = ownOf(field)
      const isComparable = own.includes(value) || (typeof value !== 'object' && (own.length === 0 || !isSample(value)))
      return foreign.length === 0 || isComparable ? { isFile: isAddress, records: foreign } : undefined
    },
  }
}

export type Records = ReturnType<typeof createRecords>
