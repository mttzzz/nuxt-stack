/* WHO IS VISIBLE IN SEARCH. The ban is a header, not `robots.txt`: a search engine will not open a page
   blocked there, will not learn of the ban, and will show its address taken from someone else's link.
   So search engines are let in, and the other crawlers are blocked. */

const SEARCH_ENGINES = ['Googlebot', 'Bingbot', 'Yandex', 'DuckDuckBot']

export interface SearchPolicy {
  /** Pages visible to search engines. */
  open: readonly string[]
  /** The site's `robots.txt`. */
  robots: string
}

/* The path as the server sees it: Cyrillic is encoded, no trailing slash. */
const asRequested = (path: string): string => new URL(path, 'http://site').pathname.replace(/(?<=.)\/$/u, '')

/** `assets` is the build assets directory: without it a crawler cannot render an open page. */
export function searchPolicy(paths: readonly string[], assets: string): SearchPolicy {
  const open = paths.map(asRequested)
  const allowed = open.length === 0 ? [] : [...open, assets]
  const lines = [
    ...SEARCH_ENGINES.map((name) => `User-agent: ${name}`),
    'Allow: /',
    '',
    'User-agent: *',
    ...allowed.map((path) => `Allow: ${path}`),
    'Disallow: /',
  ]
  return { open, robots: `${lines.join('\n')}\n` }
}

/** The project's own `X-Robots-Tag` stays. */
export function hideFromSearch(headers: Headers, url: string, { open }: SearchPolicy): void {
  const isOpen = open.length > 0 && open.includes(asRequested(url))
  if (!isOpen && !headers.has('x-robots-tag')) headers.set('x-robots-tag', 'noindex, nofollow')
}
