import { SIGN_IN_PAGE } from './sign-in-page.ts'

/* Страницу, добавленную модулем, без `definePageMeta` открывают по адресу из настройки: `access: 'public'` ставится ей при сборке, и
   дальше её читают все так же, как свою. */

export interface RoutedPage {
  path: string
  meta?: Record<string, unknown> | undefined
  redirect?: unknown
  children?: RoutedPage[] | undefined
}

/* `/docs` — это и страница `/docs/:pathMatch(.*)*`: так модули заводят разделы. */
const CATCH_ALL_TAIL = /\/:\w+\(\.\*\)\*?$/u

function childPath(parent: string, path: string): string {
  if (path.startsWith('/')) return path
  return path === '' ? parent : `${parent.replace(/\/$/u, '')}/${path}`
}

/** Страницы вместе с вложенными: полный адрес и `access` — свой или родителя. */
export function* walkPages(
  pages: readonly RoutedPage[],
  parent = '',
  inherited?: unknown,
): Generator<{ page: RoutedPage; path: string; access: unknown }> {
  for (const page of pages) {
    const path = childPath(parent, page.path)
    const access = page.meta?.access ?? inherited
    yield { page, path, access }
    yield* walkPages(page.children ?? [], path, access)
  }
}

/** Открывает страницы по адресам; адрес без страницы — ошибка: опечатка оставила бы страницу закрытой. */
export function openPages(pages: RoutedPage[], addresses: readonly string[]): void {
  const missing = new Set(addresses)
  for (const { page, path } of walkPages(pages)) {
    const address = [path, path.replace(CATCH_ALL_TAIL, '') || '/'].find((candidate) => addresses.includes(candidate))
    if (address === undefined) continue
    page.meta = { ...page.meta, access: 'public' }
    missing.delete(address)
  }
  if (missing.size > 0) {
    throw new Error(`[nuxt-stack] stack.access.publicPages: нет страниц по адресам ${[...missing].join(', ')}`)
  }
}

const REGEXP_SPECIAL = /[$()*+.?[\\\]^{|}]/gu

/* Часть адреса, как её пишет vue-router: `about`, `:id()`, `:year?`, `:rest(.*)*`. */
function segmentSource(segment: string): string {
  if (!segment.includes(':')) return `/${segment.replaceAll(REGEXP_SPECIAL, String.raw`\$&`)}`
  if (/\(\.\*\)|[*+]$/u.test(segment)) return '(?:/.*)?'
  return segment.endsWith('?') ? '(?:/[^/]+)?' : '/[^/]+'
}

/* Адреса страниц источником регулярки ES5 по `location.pathname`, без учёта регистра. Страницы входа среди них нет: она и открыта, и
   вошедшего уводит. Нет и адреса, который начинается с параметра (`[...slug].vue`): он подошёл бы любой странице. */
function pathsSource(paths: readonly string[], baseURL: string): string {
  const sources = paths
    .filter((path) => !SIGN_IN_PAGE.test(path) && !path.startsWith('/:'))
    .map((path) => {
      const segments = `${baseURL}${path}`.split('/').filter((segment) => segment !== '')
      return `^${segments.map(segmentSource).join('')}/?$`
    })
  /* `^$` не подходит ни одному адресу: таких страниц может и не быть. */
  return ['^$', ...sources].join('|')
}

/** Страницы, которые сессии не ждут. */
export function sessionlessPages(pages: readonly RoutedPage[], baseURL: string): string {
  const open = [...walkPages(pages)].filter(({ access }) => access === 'public')
  return pathsSource(
    open.map(({ path }) => path),
    baseURL,
  )
}

/** Страницы только для вошедших. Адрес бывает и в обоих списках (`/docs/:id` закрыта, `/docs/intro` открыта): главнее открытая. */
export function closedPages(pages: readonly RoutedPage[], baseURL: string): string {
  /* Со страницы с `redirect` роутер уводит раньше, чем спросит о входе: открыта ли та, куда он ведёт, здесь не видно. */
  const closed = [...walkPages(pages)].filter(({ access, page }) => access !== 'public' && page.redirect === undefined)
  return pathsSource(
    closed.map(({ path }) => path),
    baseURL,
  )
}
