/* КОГО ВИДНО В ПОИСКЕ. Запрет — заголовком, а не `robots.txt`: закрытую там страницу поисковик не откроет, запрета не узнает и покажет её
   адрес, взятый из чужой ссылки. Поэтому поисковикам вход открыт, а закрыт остальным сборщикам. */

const SEARCH_ENGINES = ['Googlebot', 'Bingbot', 'Yandex', 'DuckDuckBot']

export interface SearchPolicy {
  /** Страницы, которые поиску видны. */
  open: readonly string[]
  /** `robots.txt` сайта. */
  robots: string
}

/* Как путь видит сервер: кириллица закодирована, слеша на конце нет. */
const asRequested = (path: string): string => new URL(path, 'http://site').pathname.replace(/(?<=.)\/$/u, '')

/** `assets` — каталог сборки: без него робот открытую страницу не нарисует. */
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

/** Свой `X-Robots-Tag` проекта остаётся. */
export function hideFromSearch(headers: Headers, url: string, { open }: SearchPolicy): void {
  const isOpen = open.length > 0 && open.includes(asRequested(url))
  if (!isOpen && !headers.has('x-robots-tag')) headers.set('x-robots-tag', 'noindex, nofollow')
}
