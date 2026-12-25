/* ЗАПИСИ, КОТОРЫМИ ПРОВЕРЯЮТ ПРАВА: где в адресе и в теле стоит запись, чем её подменить и как узнать чужую в ответе и в базе. Вид записи
   узнают по имени: `client` — это `clientId`, `toClientId`, `clientIds` и `:id` после `/clients/` и `/my-clients/`. */
import { fieldOf, type Leaf, tokenOf } from './body.ts'

/** Одна запись своя, остальные чужие. Ярлык чужой — слово, которым её назовёт таблица; `foreign` — «чужая». */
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

export const word = (label: string): string => (label === 'foreign' ? 'чужая' : label)

/* Короче — это число, каких в любом ответе много. */
const MIN_LENGTH = 4

const split = (name: string): string[] =>
  name
    .replaceAll(/(?<=[\p{Ll}\d])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/gu, '-')
    .toLowerCase()
    .match(/[\p{L}\d]+/gu) ?? []
const isId = (name: string): boolean => /^ids?$/u.test(split(name).at(-1) ?? '')
/* Основа слова: `companies` и `company`, `statuses` и `status` — одно. */
const stemOf = (name: string): string => name.replace(/[es]+$/u, '').replace(/y$/u, 'i')
const wordsOf = (name: string): string[] =>
  split(name)
    .slice(0, isId(name) ? -1 : undefined)
    .map(stemOf)

/* Последнее слово поля, в котором лежит адрес или ключ файла. */
const FILE_WORDS = new Set(
  split('url uri href src path key image avatar photo picture logo pdf file attachment document scan').map(stemOf),
)
const isFile = (field: string): boolean => !isId(field) && FILE_WORDS.has(wordsOf(field).at(-1) ?? '')

const RINGS = ['9876543210', 'abcdef', 'ghijklmnopqrstuvwxyz', 'ABCDEF', 'GHIJKLMNOPQRSTUVWXYZ']

/** Id того же вида, под которым записи нет: с ответом на него сравнивают ответ на чужую. */
export function nowhere(id: string): string {
  if (/^\d{1,6}$/u.test(id)) return String(900_000_000 + Number(id))
  const turned = id.slice(-6).replaceAll(/[a-z\d]/giu, (char) => {
    const ring = RINGS.find((chars) => chars.includes(char)) ?? char
    return ring[(ring.indexOf(char) + 1) % ring.length]!
  })
  return id.slice(0, -6) + turned
}

export const foreignOf = (records: AccessRecords): Foreign[] =>
  Object.entries(records).flatMap(([label, value]) =>
    label === 'own' || value === undefined ? [] : [{ label, value }],
  )

export function createRecords(described: Readonly<Record<string, string | AccessRecords>>, files: AccessRecords = {}) {
  const kinds = Object.entries(described)
    .map(([name, records]) => ({
      words: wordsOf(name),
      records: typeof records === 'string' ? { own: records } : records,
    }))
    /* Длинное имя точнее: `projectStatus` раньше `status`. */
    .toSorted((a, b) => b.words.length - a.words.length)
  const all = kinds.map(({ records }) => records)

  function find(name: string): AccessRecords | undefined {
    const words = wordsOf(name)
    return kinds.find((kind) => Bun.deepEquals(words.slice(-kind.words.length), kind.words))?.records
  }

  const marks = new Map<string, Mark>()
  for (const { label, value } of [...all, files].flatMap(foreignOf)) {
    if (value.length < MIN_LENGTH || marks.has(value)) continue
    marks.set(value, { label, value, token: tokenOf(value) })
  }

  return {
    /** Чужое, которое ищут в ответах и в базе. */
    marks: [...marks.values()],
    /** Всё, чему положено быть в базе. */
    ids: all.flatMap((records) => Object.values(records).filter((id) => id !== undefined)),
    /** Записи параметра адреса: `path` — маршрут до него. */
    ofParameter: (path: string, name: string): AccessRecords | undefined => find(name) ?? find(path),
    /** Чем заполнить поле, чтобы ручка приняла свою запись. */
    ownOf(field: string): readonly unknown[] {
      const { own } = (isFile(field) ? files : find(field)) ?? {}
      return own === undefined ? [] : [own, Number(own), [own], [Number(own)]]
    },
    /** Чем подменить поле; `undefined` — похоже на id или файл, но не описано. */
    foreignOf({ path, value }: Leaf): { isFile: boolean; records: Foreign[] } | undefined {
      const field = fieldOf(path)
      if (isFile(field)) return files.own === undefined ? undefined : { isFile: true, records: foreignOf(files) }
      /* Своя запись узнаётся и под чужим именем: `{ target: 'c-1' }`. */
      const records = all.find(({ own }) => own !== undefined && own === String(value)) ?? find(field)
      return records === undefined && isId(field) ? undefined : { isFile: false, records: foreignOf(records ?? {}) }
    },
  }
}
export type Records = ReturnType<typeof createRecords>
