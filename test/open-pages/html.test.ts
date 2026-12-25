import { expect, test } from 'bun:test'

import { withoutApp, withoutData } from '../../src/open-pages/html.ts'

/* What is left of a `'document'` page and of a shell with an error. The same on a real build, after all of
   the project's hooks, is in app.test.ts. */

const clean = async (html: string): Promise<string> => (await withoutApp(new Response(html))).text()

/* Page pieces in order: whether each one stays. */
const PIECES: readonly (readonly [piece: string, stays: boolean])[] = [
  ['<!DOCTYPE html><html lang="ru" class="dark"><head><meta charset="utf-8"><title>Карточка</title>', true],
  ['<script type="importmap">{"imports":{"#entry":"/_nuxt/entry.js"}}</script>', false],
  ['<script src="/foreign.js" async></script>', false],
  ['<script data-stack-keep="gallery">document.title = "</" + "p>"</script>', true],
  /* A marker inside someone else's text means nothing. */
  ['<script>var mark = "<b data-stack-keep>"</script>', false],
  ['<SCRIPT TYPE="module" SRC="/_nuxt/entry.js"></SCRIPT>', false],
  ['<script type="speculationrules">{"prefetch":[]}</script>', false],
  ['<style>h1{color:red}</style>', true],
  ['<link rel="stylesheet" href="/_nuxt/entry.css" crossorigin>', true],
  ['<link rel="preload" as="font" href="/font.woff2" crossorigin>', true],
  ['<link rel="preload" as="style" href="/a.css">', true],
  ['<link rel="preload" as="script" href="/_nuxt/a.js">', false],
  ['<link rel="modulepreload" as="script" crossorigin href="/_nuxt/a.js">', false],
  ['<link rel="prefetch" as="image" href="/next.png">', false],
  ['<link rel="Manifest" href="/site.webmanifest">', false],
  ['<link rel="prefetch" href="/own.pdf" data-stack-keep>', true],
  ['<link rel="dns-prefetch" href="//cdn.example.com"><link rel="icon" href="/favicon.ico">', true],
  ['<link rel="apple-touch-icon" href="/icon.png"><link rel="canonical" href="https://example.com/cards/1">', true],
  /* The client's name goes into the page description as is: for the parser it is an attribute value, not a tag. */
  ['<meta name="description" content="ООО <script> и партнёры <link rel=manifest>">', true],
  ['</head><body class="card">', true],
  ['<p>&lt;script&gt;</p><noscript>Включите JavaScript</noscript>', true],
  ['<script type="application/json" id="__NUXT_DATA__">[]</script>', false],
  ['</body></html>', true],
]

/* The canvas that makes Safari show the page immediately: at the very start of the body. */
const CANVAS = /(?<=<body[^>]*>)<canvas aria-hidden="true" style="[^"]*"><\/canvas>/u

test('остаётся всё, кроме скриптов и того, что нужно только им', async () => {
  const cleaned = await clean(PIECES.map(([piece]) => piece).join('\n'))
  expect(cleaned).toMatch(CANVAS)
  expect(cleaned.replace(CANVAS, '')).toBe(PIECES.map(([piece, stays]) => (stays ? piece : '')).join('\n'))
})

test('страница пометила свои стили — остальные не нужны', async () => {
  const styles = [
    '<style id="nuxt-ui-colors">:root{}</style>',
    '<link rel="stylesheet" href="/_nuxt/entry.css">',
    '<link rel="preload" as="style" href="/a.css"><link rel="preload" as="font" href="/font.woff2">',
  ].join('')
  const own = '<style data-stack-keep>h1{color:red}</style><link rel="preload" as="image" href="/photo.jpg">'
  expect(await clean(`<head>${styles}${own}</head>`)).toBe(`<head>${own}</head>`)
})

test.each([
  ['страница', withoutApp],
  ['оболочка', withoutData],
])('код и заголовки ответа прежние: %s', async (_name, clear) => {
  const headers = { 'content-type': 'text/html;charset=utf-8', 'x-own': '1' }
  const cleaned = await clear(new Response('<script></script>', { status: 404, headers }))
  expect(cleaned.status).toBe(404)
  expect(Object.fromEntries(cleaned.headers)).toEqual(headers)
})

test('в оболочке нет данных, а настройки и приложение на месте', async () => {
  const [config, app] = ['<script>window.__NUXT__={}</script>', '<script type="module" src="/_nuxt/entry.js"></script>']
  const data = '<script type="application/json" id="__NUXT_DATA__">[{"error":1},{"status":2},404]</script>'
  expect(await withoutData(new Response(config + data + app)).text()).toBe(config + app)
})
