/* TEST STAND WITH DELIBERATE DEFECTS: a single server without Nuxt. The pages are given a stand-in router:
   the inspection learns the addresses from it. */
import { ACTED, ACTED_CORRECT, ICON_ROWS, LATE_WRITES } from './act.ts'
import { HELD, HELD_CORRECT } from './held.ts'
import { installKit } from './kit.ts'
import { CORRECT, DEFECTS, PHONE_ONLY } from './look.ts'
import { PHONE_PASS } from './phone.ts'
import { PORTAL } from './portal.ts'

export interface StandPage {
  html: string
  viewport?: string
  script?: () => unknown
  /** Its bare icons say what they do. */
  hasHints?: boolean
}
const told = (pages: Record<string, StandPage>): Record<string, StandPage> =>
  Object.fromEntries(Object.entries(pages).map(([path, page]) => [path, { ...page, hasHints: true }]))

const PAGES: Record<string, StandPage> = {
  ...DEFECTS,
  ...PHONE_ONLY,
  ...told(Object.fromEntries(Object.entries(CORRECT).map(([path, html]) => [path, { html }]))),
  ...ACTED,
  ...told(ACTED_CORRECT),
  ...LATE_WRITES,
  ...ICON_ROWS,
  ...PORTAL,
  ...PHONE_PASS,
  ...HELD,
  ...HELD_CORRECT,
}

const STYLE = `
  body { margin: 0; font: 16px sans-serif; color: #111; background: #fff }
  button, input { font: inherit; min-height: 32px; padding: 4px 10px }
  table { border-collapse: collapse }
  td, th { padding: 8px }
  .animate-spin { display: inline-block; width: 16px; height: 16px; border: 2px solid }`

const documentOf = (
  { html, script, hasHints, viewport = 'width=device-width' }: StandPage,
  routes: readonly string[],
): string => `<!doctype html>
<html lang="ru" class="light">
<head>
  <meta charset="utf-8"><meta name="viewport" content="${viewport}"><meta name="apple-mobile-web-app-capable" content="yes"><link rel="icon" href="data:,"><title>Стенд</title>
  <style>${STYLE}</style>
  <script>(${installKit.toString()})(${JSON.stringify(routes)})</script>
</head>
<body>${html}${hasHints ? '<script>kit.hints()</script>' : ''}${script === undefined ? '' : `<script>(${script.toString()})()</script>`}</body>
</html>`

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const PEOPLE = [
  { id: 1, name: 'Анна Ковалёва' },
  { id: 2, name: 'Мария Лис' },
]

function answer(path: string, url: URL, cookie: string): Response {
  if (path === '/api/auth/get-session') return Response.json({ user: { name: 'Анна' } })
  /* The role is a cookie: only the endpoint that refuses sees it. */
  if (path === '/api/refused' || (path === '/api/salary' && cookie.includes('role=manager'))) {
    return Response.json({ message: 'Нет доступа' }, { status: 403 })
  }
  if (path === '/api/table') {
    const query = url.searchParams.get('q') ?? ''
    return Response.json(PEOPLE.filter(({ name }) => name.includes(query)))
  }
  return Response.json(PEOPLE.map(({ id, name }) => ({ id, name: `${name}, ${path.slice('/api/'.length)}` })))
}

/** `routes`: the pages the router knows about; if omitted, all of them. */
export function startStand(routes: readonly string[] = Object.keys(PAGES)) {
  /* Writes that reached the server. */
  const writes: string[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url)
      const { pathname } = url
      if (!['GET', 'HEAD'].includes(request.method)) writes.push(`${request.method} ${pathname}`)
      if (pathname === '/_nuxt/builds/latest.json') return Response.json({ id: 'own' })
      if (pathname === '/photos/lazy.gif') return new Response(GIF, { headers: { 'content-type': 'image/gif' } })
      if (pathname === '/api/never') await new Promise(() => {})
      if (pathname === '/card-code.js') {
        await Bun.sleep(3_000)
        return new Response('', { headers: { 'content-type': 'text/javascript' } })
      }
      if (pathname.startsWith('/api/')) return answer(pathname, url, request.headers.get('cookie') ?? '')
      const page = PAGES[pathname]
      if (page === undefined) return new Response('Page not found', { status: 404 })
      return new Response(documentOf(page, routes), { headers: { 'content-type': 'text/html; charset=utf-8' } })
    },
  })
  return { origin: `http://127.0.0.1:${String(server.port)}`, writes, stop: () => server.stop(true) }
}
