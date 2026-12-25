import { defineHandler } from 'nitro/h3'
import { getRouteRules } from 'nuxt/server'

import { forms, guests, renderer } from '#nuxt-stack/open-pages'

import { SIGN_IN_PATH } from '../../access/sign-in-page.ts'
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

async function formPage({ pathname, search, searchParams }: URL): Promise<string | undefined> {
  const page = await pages.get(pathname)?.()
  if (page === undefined) return undefined
  /* Адрес возврата приложение прочтёт из адресной строки. Любой другой параметр страница вправе показать (кто просит доступ, почему выгнали),
     а автоповтору нужны другие адреса файлов. */
  if ([...searchParams.keys()].every((name) => name === 'redirect')) return page
  const own = draw(pathname + search).catch((error: unknown) => {
    report(`${pathname}?…`, error)
    return undefined
  })
  return patiently(own)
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
  /* В dev — как есть: ошибку страницы разработчик обязан увидеть. */
  if (import.meta.dev && forms.includes(url.pathname)) return renderer.fetch(req)

  /* Вошедшего приложение уводит ещё до того, как запустится поверх формы: готовый HTML достался бы другой странице. */
  if (isRead(req) && !SESSION_COOKIE.test(req.headers.get('cookie') ?? '')) {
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
