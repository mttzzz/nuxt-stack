import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { addPlugin } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { closedPages, type RoutedPage, sessionlessPages, walkPages } from '../access/public-pages.ts'
import { SIGN_IN_PATH } from '../access/sign-in-page.ts'
import { languagesOf } from '../words/languages.ts'

/** `'document'` — finished HTML without a single script; `'form'` — the form is in the finished HTML, and the app starts on top of it. */
export type OpenPage = 'document' | 'form'
export type OpenPages = Readonly<Record<`/${string}`, OpenPage>>

/* For the sake of links to pages without scripts, Nuxt puts prefetch rules and a transition animation on EVERY page of the app: the browser
   would open a card in advance as soon as the mouse passed over a link. */
const RENDERER_CONFIG = 'nuxt/internal/renderer-config'
const LINK_HINTS = /^export const NUXT_NO_SCRIPTS_PATTERNS = .*$/mu

const regexp = (source: string): string => `new RegExp(${JSON.stringify(source)}, 'iu')`

/* A typo in an address would silently leave the page as it was. */
function assertPages(addresses: readonly string[], pages: readonly RoutedPage[]): void {
  const paths = [...walkPages(pages)].map(({ path }) => path)
  const missing = addresses.filter((address) => {
    const prefix = address.replace(/\*+$/u, '')
    return !paths.some((path) => (prefix === address ? path === address : path.startsWith(prefix)))
  })
  if (missing.length > 0) throw new Error(`[nuxt-stack] stack.openPages: нет страниц по адресам ${missing.join(', ')}`)
}

/**
 * Open pages are rendered by the running server, the rest of the app remains an SPA. `hasAccess`: the project's
 * open pages are marked for `stack.access`; only then is it known from which pages a guest can be sent
 * to the login page.
 */
export function setupOpenPages(openPages: OpenPages, hasAccess: boolean, nuxt: Nuxt): void {
  const { options } = nuxt
  const { routeRules } = options
  if (options.app.baseURL !== '/' || (options.ssr && routeRules['/**']?.ssr !== false)) {
    throw new Error('[nuxt-stack] stack.openPages нужны `ssr: false` и `app.baseURL: "/"`')
  }
  const entries = Object.entries(openPages)
  const forms = entries.filter(([, kind]) => kind === 'form').map(([address]) => address)
  if (forms.some((address) => address.includes('*'))) {
    throw new Error("[nuxt-stack] stack.openPages: у `'form'` — точный адрес страницы, без `*`")
  }
  /* Otherwise a second request renders the error, at its own address, and the app shell would arrive instead
     of a page without scripts. */
  if (forms.length < entries.length && !options.experimental.inlineErrorRendering) {
    throw new Error("[nuxt-stack] stack.openPages: странице `'document'` нужен `future.compatibilityVersion: 5`")
  }

  for (const [address, kind] of entries) {
    routeRules[address] = { ...routeRules[address], ssr: true, ...(kind === 'document' && { noScripts: true }) }
  }
  /* A global `ssr: false` would turn off server rendering entirely, together with the page rules. */
  if (!options.ssr) {
    routeRules['/**'] = { ...routeRules['/**'], ssr: false }
    /* Not earlier: modules must see an SPA. With `ssr: true` Nuxt UI would move the palette into a separate
       file, and every page would wait for it on startup. */
    nuxt.hook('build:before', () => {
      options.ssr = true
    })
    /* Reads the data of the rendered page; Nuxt does not add it to an app with `ssr: false`. */
    addPlugin({ src: join(options.appDir, 'plugins/revive-payload.client'), mode: 'client' })
  }

  let pages: RoutedPage[] = []
  nuxt.hook('pages:resolved', (resolved) => {
    pages = resolved
    assertPages(
      entries.map(([address]) => address),
      pages,
    )
  })
  const leadsGuests = hasAccess && forms.includes(SIGN_IN_PATH)
  if (leadsGuests) {
    const { experimental } = options
    /* Otherwise `access` from `definePageMeta` is not visible at build time. */
    experimental.extraPageMetaExtractionKeys = [...(experimental.extraPageMetaExtractionKeys ?? []), 'access']
  }

  nuxt.hook('nitro:init', ({ options: { renderer, virtual } }) => {
    if (!renderer?.handler) throw new Error('[nuxt-stack] stack.openPages: в этой сборке нет рендерера Nuxt')
    const nuxtRenderer = renderer.handler
    renderer.handler = fileURLToPath(new URL('./runtime/renderer.ts', import.meta.url))
    /* A function: the pages become known after the modules. */
    virtual['#nuxt-stack/open-pages'] = () => {
      const guests = `{ closed: ${regexp(closedPages(pages, '/'))}, open: ${regexp(sessionlessPages(pages, '/'))} }`
      return [
        `export { default as renderer } from ${JSON.stringify(nuxtRenderer)}`,
        `export const forms = ${JSON.stringify(forms)}`,
        `export const guests = ${leadsGuests ? guests : 'undefined'}`,
        `export const languages = ${JSON.stringify(languagesOf(nuxt))}`,
      ].join('\n')
    }

    const config = virtual[RENDERER_CONFIG]
    if (typeof config !== 'function') return
    virtual[RENDERER_CONFIG] = async () => {
      const code = await config()
      return code.replace(LINK_HINTS, 'export const NUXT_NO_SCRIPTS_PATTERNS = []')
    }
  })
}
