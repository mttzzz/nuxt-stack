import { afterAll, beforeAll, expect, test } from 'bun:test'

import { documentPage } from '../../src/test/open-pages.ts'

/* What `documentPage` holds any page without scripts to, whatever its words. The package does not let these defects through, so the pages that have them
   are written here. */

const OWN = '<style data-stack-keep>h1{color:red}</style>'
const PAGES: Record<string, [head: string, lang?: string]> = {
  '/plain': ['<link rel="stylesheet" href="/_nuxt/entry.css"><link rel="icon" href="/favicon.ico">'],
  '/own': [`${OWN}<link rel="preload" as="image" href="/photo.jpg"><link rel="stylesheet" href="/print.css">`],
  '/no-lang': ['', ''],
  '/manifest': ['<link rel="Manifest" href="/site.webmanifest">'],
  '/app-style': [`${OWN}<link rel="stylesheet" href="/_nuxt/entry.css" crossorigin>`],
  '/app-font': [`${OWN}<link rel="preload" as="font" href="https://cdn.example.com/_nuxt/fonts/a.woff2" crossorigin>`],
}

let server: ReturnType<typeof Bun.serve>
beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const [head, lang = ' lang="ru"'] = PAGES[new URL(request.url).pathname]!
      return new Response(
        `<!DOCTYPE html><html${lang}><head><title>Card</title>${head}</head><body><h1>Kitchen</h1></body></html>`,
        { headers: { 'content-type': 'text/html' } },
      )
    },
  })
})
afterAll(() => server.stop(true))

const check = (path: string): Promise<void> => documentPage(new URL(path, server.url).href, { text: 'Kitchen' })

test.each(['/plain', '/own'])('%s passes: the styles of the app stay on a page that lives on them', async (path) => {
  await check(path)
})

test.each([
  ['/no-lang', 'no language of the page: <html lang>'],
  ['/manifest', 'the manifest of the app'],
  ['/app-style', 'files of the app beside the styles of the page: /_nuxt/entry.css'],
  ['/app-font', 'files of the app beside the styles of the page: https://cdn.example.com/_nuxt/fonts/a.woff2'],
])('%s fails and says why', async (path, problem) => {
  await expect(check(path)).rejects.toThrow(problem)
})
