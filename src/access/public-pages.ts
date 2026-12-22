/* Страницу, добавленную модулем, без `definePageMeta` открывают по адресу из настройки: `access: 'public'` ставится ей при сборке, и
   дальше её читают все так же, как свою. */

export interface RoutedPage {
  path: string
  meta?: Record<string, unknown> | undefined
  children?: RoutedPage[] | undefined
}

/* `/docs` — это и страница `/docs/:pathMatch(.*)*`: так модули заводят разделы. */
const CATCH_ALL_TAIL = /\/:\w+\(\.\*\)\*?$/u

function childPath(parent: string, path: string): string {
  if (path.startsWith('/')) return path
  return path === '' ? parent : `${parent.replace(/\/$/u, '')}/${path}`
}

/** Открывает страницы по адресам; адрес без страницы — ошибка: опечатка оставила бы страницу закрытой. */
export function openPages(pages: RoutedPage[], addresses: readonly string[]): void {
  const missing = new Set(addresses)
  function visit(routed: RoutedPage[], parent: string): void {
    for (const page of routed) {
      const path = childPath(parent, page.path)
      const address = [path, path.replace(CATCH_ALL_TAIL, '') || '/'].find((candidate) => addresses.includes(candidate))
      if (address !== undefined) {
        page.meta = { ...page.meta, access: 'public' }
        missing.delete(address)
      }
      visit(page.children ?? [], path)
    }
  }
  visit(pages, '')
  if (missing.size > 0) {
    throw new Error(`[nuxt-stack] stack.access.publicPages: нет страниц по адресам ${[...missing].join(', ')}`)
  }
}
