import { SIGN_IN_PAGE } from './sign-in-page.ts'

/* A page added by a module, without `definePageMeta`, is opened by its address from the setting: `access: 'public'` is set on it at build
   time, and from then on everyone reads it the same way as their own. */

export interface RoutedPage {
  path: string
  meta?: Record<string, unknown> | undefined
  redirect?: unknown
  children?: RoutedPage[] | undefined
}

/* `/docs` also means the page `/docs/:pathMatch(.*)*`: this is how modules create sections. */
const CATCH_ALL_TAIL = /\/:\w+\(\.\*\)\*?$/u

function childPath(parent: string, path: string): string {
  if (path.startsWith('/')) return path
  return path === '' ? parent : `${parent.replace(/\/$/u, '')}/${path}`
}

/** Pages together with nested ones: the full path and `access`, its own or the parent's. */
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

/** Opens pages by address; an address with no page is an error: a typo would leave the page closed. */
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

/* A path segment as vue-router writes it: `about`, `:id()`, `:year?`, `:rest(.*)*`. */
function segmentSource(segment: string): string {
  if (!segment.includes(':')) return `/${segment.replaceAll(REGEXP_SPECIAL, String.raw`\$&`)}`
  if (/\(\.\*\)|[*+]$/u.test(segment)) return '(?:/.*)?'
  return segment.endsWith('?') ? '(?:/[^/]+)?' : '/[^/]+'
}

/* Page addresses as the source of an ES5 regex over `location.pathname`, case-insensitive. The sign-in page is not among them: it is open
   and also redirects a signed-in user away. Nor is an address that starts with a parameter (`[...slug].vue`): it would match any page. */
function pathsSource(paths: readonly string[], baseURL: string): string {
  const sources = paths
    .filter((path) => !SIGN_IN_PAGE.test(path) && !path.startsWith('/:'))
    .map((path) => {
      const segments = `${baseURL}${path}`.split('/').filter((segment) => segment !== '')
      return `^${segments.map(segmentSource).join('')}/?$`
    })
  /* `^$` matches no address: there may be no such pages at all. */
  return ['^$', ...sources].join('|')
}

/** Pages that do not wait for the session. */
export function sessionlessPages(pages: readonly RoutedPage[], baseURL: string): string {
  const open = [...walkPages(pages)].filter(({ access }) => access === 'public')
  return pathsSource(
    open.map(({ path }) => path),
    baseURL,
  )
}

/** Pages for signed-in users only. A path can be in both lists (`/docs/:id` closed, `/docs/intro` open): the open one wins. */
export function closedPages(pages: readonly RoutedPage[], baseURL: string): string {
  /* The router redirects away from a page with `redirect` before asking about sign-in: whether the target is open is not visible here. */
  const closed = [...walkPages(pages)].filter(({ access, page }) => access !== 'public' && page.redirect === undefined)
  return pathsSource(
    closed.map(({ path }) => path),
    baseURL,
  )
}
