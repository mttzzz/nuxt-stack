import { defineHandler } from 'nitro/h3'
import { getRouteRules } from 'nuxt/server'

import { forms, guests, renderer } from '#nuxt-stack/open-pages'

import { SIGN_IN_PATH } from '../../access/sign-in-page.ts'
import { RETRY_MARKER } from '../../deploy-guard/retry-marker.ts'
import { isRead } from '../../request-kind.ts'
import { createLogger, createLogThrottle } from '../../sentry/runtime/logger.ts'
import { firstFrame, withoutApp, withoutData } from '../html.ts'
import { patiently, storedPage } from '../stored-page.ts'

/* НА МЕСТЕ РЕНДЕРЕРА NUXT, а не среди middleware: ручки, файлы и вебхуки отвечают раньше, и сюда доходит только то, на что Nuxt ответил бы
   страницей. Здесь же и последнее слово о HTML: скрипт, который плагин проекта дописал в готовый документ, любой хук рендерера уже не увидел
   бы. */

/* Приставку имени каждый проект ставит свою, а хвост у Better Auth один. Жива ли сессия, здесь не спрашиваем: с истёкшей приложение
   разберётся само, как и раньше. */
const SESSION_COOKIE = /(?:^|;)\s*[^=;]*\.session_token=/u
const FIELD = /<input\b/iu

/* What a page is drawn from, among the names of a query. With `redirect`, which the app reads from the address itself, and with what counters append
   to any link, everyone gets the stored page. The signed query of an OAuth connection (Better Auth) is drawn for its request: the page says who is
   asking. Nothing else is guessed at: the guest gets the shell, and the app reads the address. */
const UNREAD = /^(?:redirect|utm_\w+|(?:fb|g|y|ys)clid|msclkid)$/u
const SIGNED = 'sig'
const isDrawn = ({ searchParams }: URL): boolean =>
  searchParams.has(SIGNED) || [...searchParams.keys()].every((name) => UNREAD.test(name))

/* A draw holds the whole server for milliseconds: at most this many at once, and the probe of the pod still gets its turn. */
const MAX_DRAWS = 4

const logger = createLogger('open-pages')
const isNews = createLogThrottle(60_000)
function report(path: string, error: unknown): void {
  if (isNews(path) !== undefined) logger.error(`сервер не нарисовал ${path}: гости ждут форму от приложения`, error)
}

/* Своим запросом, без единого слова от гостя: ни cookie, ни заголовков, ни имени сервера. Страница уйдёт всем, и чужому в ней взяться
   неоткуда. Одноразовому в ней тоже не место: с `nonce` в CSP хранить её станет нельзя. */
async function draw(path: string): Promise<string> {
  const request = new Request(`http://localhost${path}`)
  /* Сбой нужен сам: без пометки Nuxt нарисовал бы вместо него `error.vue`. */
  Object.assign(request, { context: { nuxt: { '~rendering-error': true } } })
  const response = await renderer.fetch(request)
  const html = await response.text()
  /* Код 200 ничего не доказывает: на сервере страница могла нарисовать «подождите» или свой отказ. */
  if (!response.ok || !FIELD.test(html)) throw new Error(`в HTML нет поля ввода, код ${String(response.status)}`)
  return new HTMLRewriter().on('body', firstFrame).transform(html)
}

const pages = new Map(
  forms.map((path) => [
    path,
    storedPage(
      () => draw(path),
      (error) => {
        report(path, error)
      },
    ),
  ]),
)

let drawing = 0
/** The page for one request alone; `undefined` — too many at once, or it failed. */
async function drawOwn({ pathname, search }: URL): Promise<string | undefined> {
  if (drawing >= MAX_DRAWS) return undefined
  drawing += 1
  try {
    /* A draw is one synchronous stretch: without a turn of the loop the requests that came together would not be counted. */
    await new Promise<void>((resolve) => setImmediate(resolve))
    return await draw(pathname + search)
  } catch (error) {
    report(`${pathname}?…`, error)
    return undefined
  } finally {
    drawing -= 1
  }
}

async function formPage(url: URL): Promise<string | undefined> {
  if (!isDrawn(url)) return undefined
  const page = await pages.get(url.pathname)?.()
  if (page === undefined) return undefined
  return url.searchParams.has(SIGNED) ? patiently(drawOwn(url)) : page
}

/* 302, а не 301: постоянный браузер запомнил бы, и вошедший не попал бы к себе. */
function toSignIn({ pathname, search }: URL): Response {
  /* Браузер вернётся за формой через миг: первому же гостю ждать её не придётся. */
  void pages.get(SIGN_IN_PATH)?.()
  const target = pathname + search
  /* As the router of the app writes it, letter for letter. */
  const redirect = encodeURIComponent(target).replaceAll(/%(?:24|2C|2F|3A|3B|3D|3F|40|5B|5D|7C)/gu, decodeURIComponent)
  const location = target === '/' ? SIGN_IN_PATH : `${SIGN_IN_PATH}?redirect=${redirect}`
  return new Response(null, { status: 302, headers: { location } })
}

export default defineHandler(async (event) => {
  const { context, req, url } = event
  if (getRouteRules(event).noScripts) return withoutApp(await renderer.fetch(req))

  /* A signed-in person is taken away before the app starts over the form: the drawn page would be hydrated as another one. A load that is tried
     again gets the shell: its inline script takes the marker out of the address, and a drawn page would bring it back with its own path. */
  const isGuest = !SESSION_COOKIE.test(req.headers.get('cookie') ?? '') && !url.searchParams.has(RETRY_MARKER)
  if (isRead(req) && isGuest) {
    /* In dev nothing is stored, and a failure of the page reaches the developer as it is. */
    if (import.meta.dev && forms.includes(url.pathname) && isDrawn(url)) return renderer.fetch(req)
    const html = await formPage(url)
    if (html !== undefined) return new Response(html, { headers: { 'content-type': 'text/html;charset=utf-8' } })
    const isNavigation = req.headers.get('accept')?.includes('text/html') === true
    /* `?error=` is how Better Auth brings back a refusal it has nobody else to tell: the words for it are in the project's own code in the tab. */
    const isRefusal = url.searchParams.has('error')
    if (isNavigation && !isRefusal && guests?.closed.test(url.pathname) && !guests.open.test(url.pathname))
      return toSignIn(url)
  }

  /* Остальное рисует браузер, и ошибку тоже. При включённой серверной отрисовке Nuxt рисовал бы её здесь: `error.vue` проекта этого не ждёт,
     а гость увидел бы её вместо входа. По той же причине в оболочке не остаётся и данных: в них лежит эта ошибка. */
  context.nuxt = { ...context.nuxt, noSSR: true }
  const shell = await renderer.fetch(req)
  return shell.ok ? shell : withoutData(shell)
})
