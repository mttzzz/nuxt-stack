import { defineHandler } from 'nitro/h3'
import { getRouteRules } from 'nuxt/server'

import { forms, guests, renderer } from '#nuxt-stack/open-pages'

import { SIGN_IN_PATH } from '../../access/sign-in-page.ts'
import { isRead } from '../../request-kind.ts'
import { createLogger, createLogThrottle } from '../../sentry/runtime/logger.ts'
import { firstFrame, withoutApp, withoutData } from '../html.ts'
import { patiently, storedPage } from '../stored-page.ts'

/* IN PLACE OF THE NUXT RENDERER, not among the middleware: endpoints, files and webhooks respond earlier,
   and only what Nuxt would answer with a page gets here. This is also the last word on the HTML: a script
   that a project plugin appended to the finished document would no longer be seen by any renderer hook. */

/* Each project sets its own name prefix, but Better Auth has one suffix. Whether the session is alive is
   not asked here: the app will deal with an expired one itself, as before. */
const SESSION_COOKIE = /(?:^|;)\s*[^=;]*\.session_token=/u
const FIELD = /<input\b/iu

const logger = createLogger('open-pages')
const isNews = createLogThrottle(60_000)
function report(path: string, error: unknown): void {
  if (isNews(path) !== undefined) logger.error(`сервер не нарисовал ${path}: гости ждут форму от приложения`, error)
}

/* With a request of our own, without a single word from the guest: no cookies, no headers, no server name.
   The page will go to everyone, and there is nowhere for anything of someone else's to come from. Nothing
   single-use belongs in it either: with a `nonce` in CSP it could no longer be stored. */
async function draw(path: string): Promise<string> {
  const request = new Request(`http://localhost${path}`)
  /* The failure itself is needed: without the mark Nuxt would render `error.vue` instead. */
  Object.assign(request, { context: { nuxt: { '~rendering-error': true } } })
  const response = await renderer.fetch(request)
  const html = await response.text()
  /* Status 200 proves nothing: on the server the page could have rendered “please wait” or its own refusal. */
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

/* 302, not 301: the browser would remember a permanent one, and a signed-in user would not get to their own pages. */
function toSignIn({ pathname, search }: URL): Response {
  /* The browser will come back for the form in a moment: even the first guest will not have to wait for it. */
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

  /* The browser renders the rest, the error too. With server-side rendering on, Nuxt would render it here:
     the project's `error.vue` does not expect that, and the guest would see it instead of the sign-in. For the
     same reason no data is left in the shell either: that error is in it. */
  context.nuxt = { ...context.nuxt, noSSR: true }
  const shell = await renderer.fetch(req)
  return shell.ok ? shell : withoutData(shell)
})
