export interface Order {
  id: number
  number: string
  client: string
  status: 'new' | 'work' | 'done'
  amount: number
  createdAt: string
}

const CLIENTS = [
  'Ромашка',
  'Василёк и сыновья',
  'Северный ветер',
  'Общество с ограниченной ответственностью «Дальний берег» и партнёры',
]
const STATUSES = ['new', 'work', 'done'] as const
const HOUR = 3_600_000
const NEWEST = Date.UTC(2026, 11, 1)

/* Newest first; ids grow with age: the row № N on the screen has id N. */
const ORDERS: Order[] = Array.from({ length: 12_363 }, (_, index) => ({
  id: index + 1,
  number: `З-${String(index + 1).padStart(5, '0')}`,
  client: CLIENTS[index % CLIENTS.length]!,
  status: STATUSES[index % STATUSES.length]!,
  amount: ((index * 7919) % 100_000) + 0.5,
  createdAt: new Date(NEWEST - index * HOUR).toISOString(),
}))

/* Each test has its own book (the `x-book` header): the orders it adds or deletes are not seen by others. */
interface Book {
  added: Order[]
  removed: Set<number>
}
const books = new Map<string, Book>()

export function bookOf({ req }: { req: Request }): Book {
  const name = req.headers.get('x-book') ?? ''
  const book = books.get(name) ?? { added: [], removed: new Set() }
  books.set(name, book)
  return book
}

export const ordersOf = ({ added, removed }: Book): Order[] =>
  [...added, ...ORDERS].filter(({ id }) => !removed.has(id))

export function newOrder(book: Book): Order {
  const id = 100_001 + book.added.length
  const createdAt = new Date(NEWEST + (book.added.length + 1) * HOUR).toISOString()
  return {
    id,
    number: `Н-${String(book.added.length + 1)}`,
    client: 'Новый клиент',
    status: 'new',
    amount: 1,
    createdAt,
  }
}
