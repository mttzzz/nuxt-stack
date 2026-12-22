/* ПЕРВЫЕ СТРАНИЦЫ на время жизни вкладки: таблица, на которую вернулись, показывает прошлую, пока едет свежая. Ключ несёт
   того, кто смотрит, адрес и выборку. */

import type { ListPage } from './rows.ts'

/* Одна страница на выборку; дальше вытесняется та, которой давно не пользовались. */
const LIMIT = 24

/* `Map` помнит порядок вставки: первыми идут давние. */
const pages = new Map<string, ListPage<unknown>>()

export function readPage<Row, Extra>(key: string): ListPage<Row, Extra> | undefined {
  const page = pages.get(key)
  if (page !== undefined) {
    pages.delete(key)
    pages.set(key, page)
  }
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ключ несёт адрес, а по адресу строки одного типа */
  return page as ListPage<Row, Extra> | undefined
}

export function writePage(key: string, page: ListPage<unknown>): void {
  pages.delete(key)
  pages.set(key, page)
  for (const oldest of pages.keys()) {
    if (pages.size <= LIMIT) return
    pages.delete(oldest)
  }
}

export function dropPage(key: string): void {
  pages.delete(key)
}

let generation = 0

/** Растёт с каждым `clearListCache()`: прочитанное селектами до него тоже забывается. */
export const cacheGeneration = (): number => generation

/** Забыть все первые страницы и прочитанное селектами: выход и смена аккаунта. */
export function clearListCache(): void {
  pages.clear()
  generation += 1
}
