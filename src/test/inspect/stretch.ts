/* HOSTILE DATA WITHOUT SEEDING: a real server response in which everything is long, or there are many rows,
   or none at all. Ids, dates, addresses and codes stay as they are, so no knowledge of the project is needed. */

export type Stretch = 'длинно' | 'много' | 'пусто'

const MANY_ROWS = 60
const DATE = /^\d{4}-\d\d-\d\d/u
const MAIL = /^[^\s@]+@(?<host>[^\s@]+\.\w+)$/u
const AMOUNT = /^-?\d+\.\d{2}$/u
const HUMAN = /[а-яё]/iu
const TOTAL = /^(?:total|count|totalItems)$/iu

function longer(text: string): string {
  const words = text.split(' ')
  let long = text
  for (let i = 0; long.length < Math.max(48, text.length * 1.6); i += 1) {
    long += ` ${words[i % words.length]!.toLowerCase()}`
  }
  return long.slice(0, 120)
}

function longText(text: string): string {
  if (DATE.test(text)) return text
  const host = MAIL.exec(text)?.groups?.host
  if (host !== undefined) return `konstantinopolskaya.anna-mikhailovna@${host}`
  if (AMOUNT.test(text)) return String(Number(text) * 1000 + 0.99)
  return HUMAN.test(text) && text.length > 2 ? longer(text) : text
}

const isRow = (value: unknown): value is { id: unknown } => typeof value === 'object' && value !== null && 'id' in value

function manyRows(rows: unknown[]): unknown[] {
  if (rows.length < 2 || !rows.every(isRow)) return rows
  return Array.from({ length: MANY_ROWS }, (_, index) => {
    const row = rows[index % rows.length]
    if (index < rows.length || !isRow(row)) return row
    return { ...row, id: typeof row.id === 'number' ? row.id + 100_000 * index : `${String(row.id)}-${index}` }
  })
}

export function stretch(value: unknown, how: Stretch, key = ''): unknown {
  if (Array.isArray(value)) {
    if (how === 'пусто') return []
    const rows = value.map((item) => stretch(item, how, key))
    return how === 'много' ? manyRows(rows) : rows
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, stretch(item, how, name)]))
  }
  if (how === 'пусто' && typeof value === 'number' && TOTAL.test(key)) return 0
  if (how !== 'длинно') return value
  if (typeof value === 'string') return longText(value)
  if (typeof value === 'number' && !Number.isInteger(value)) return Math.round(value * 100_000) / 100
  return value
}
