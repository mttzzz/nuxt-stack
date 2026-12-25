import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { addPlugin } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { closedPages, type RoutedPage, sessionlessPages, walkPages } from '../access/public-pages.ts'
import { SIGN_IN_PATH } from '../access/sign-in-page.ts'

/** `'document'` — готовый HTML без единого скрипта; `'form'` — форма в готовом HTML, а приложение запускается поверх неё. */
export type OpenPage = 'document' | 'form'
export type OpenPages = Readonly<Record<`/${string}`, OpenPage>>

/* Ради ссылок на страницы без скриптов Nuxt кладёт на КАЖДУЮ страницу приложения правила предзагрузки и анимацию перехода: браузер
   открывал бы карточку заранее, едва мышь прошла над ссылкой. */
const RENDERER_CONFIG = 'nuxt/internal/renderer-config'
const LINK_HINTS = /^export const NUXT_NO_SCRIPTS_PATTERNS = .*$/mu

const regexp = (source: string): string => `new RegExp(${JSON.stringify(source)}, 'iu')`

/* Опечатка в адресе молча оставила бы страницу прежней. */
function assertPages(addresses: readonly string[], pages: readonly RoutedPage[]): void {
  const paths = [...walkPages(pages)].map(({ path }) => path)
  const missing = addresses.filter((address) => {
    const prefix = address.replace(/\*+$/u, '')
    return !paths.some((path) => (prefix === address ? path === address : path.startsWith(prefix)))
  })
  if (missing.length > 0) throw new Error(`[nuxt-stack] stack.openPages: нет страниц по адресам ${missing.join(', ')}`)
}

/**
 * Открытые страницы рисует работающий сервер, остальное приложение остаётся SPA. `hasAccess` — открытые страницы проекта помечены для
 * `stack.access`: только тогда известно, с каких гостя можно увести на вход.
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
  /* Иначе ошибку рисует второй запрос, уже по своему адресу, и вместо страницы без скриптов пришла бы оболочка приложения. */
  if (forms.length < entries.length && !options.experimental.inlineErrorRendering) {
    throw new Error("[nuxt-stack] stack.openPages: странице `'document'` нужен `future.compatibilityVersion: 5`")
  }

  for (const [address, kind] of entries) {
    routeRules[address] = { ...routeRules[address], ssr: true, ...(kind === 'document' && { noScripts: true }) }
  }
  /* Общий `ssr: false` выключил бы серверную отрисовку целиком, вместе с правилами страниц. */
  if (!options.ssr) {
    routeRules['/**'] = { ...routeRules['/**'], ssr: false }
    /* Не раньше: модули обязаны видеть SPA. Nuxt UI при `ssr: true` вынес бы палитру в отдельный файл, и запуска ждала бы каждая страница. */
    nuxt.hook('build:before', () => {
      options.ssr = true
    })
    /* Читает данные нарисованной страницы; приложению с `ssr: false` Nuxt его не ставит. */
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
    /* Иначе `access` из `definePageMeta` при сборке не виден. */
    experimental.extraPageMetaExtractionKeys = [...(experimental.extraPageMetaExtractionKeys ?? []), 'access']
  }

  nuxt.hook('nitro:init', ({ options: { renderer, virtual } }) => {
    if (!renderer?.handler) throw new Error('[nuxt-stack] stack.openPages: в этой сборке нет рендерера Nuxt')
    const nuxtRenderer = renderer.handler
    renderer.handler = fileURLToPath(new URL('./runtime/renderer.ts', import.meta.url))
    /* Функция: страницы становятся известны после модулей. */
    virtual['#nuxt-stack/open-pages'] = () => {
      const guests = `{ closed: ${regexp(closedPages(pages, '/'))}, open: ${regexp(sessionlessPages(pages, '/'))} }`
      return [
        `export { default as renderer } from ${JSON.stringify(nuxtRenderer)}`,
        `export const forms = ${JSON.stringify(forms)}`,
        `export const guests = ${leadsGuests ? guests : 'undefined'}`,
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
