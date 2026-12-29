import { defineHandler } from 'nitro/h3'
import { getRouteRules } from 'nuxt/server'

import { forms, guests, languages, renderer } from '#nuxt-stack/open-pages'

import { SIGN_IN_PATH } from '../../access/sign-in-page.ts'
import { RETRY_MARKER } from '../../deploy-guard/retry-marker.ts'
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

/* With a request of our own, without a single word from the guest: no cookies but the language, one of those listed, no headers, no server name.
   The page will go to everyone, and there is nowhere for anything of someone else's to come from. Nothing
   single-use belongs in it either: with a `nonce` in CSP it could no longer be stored. */
async function draw(path: string, language: string): Promise<string> {
  const request = new Request(`http://localhost${path}`)
  if (languages?.detection) request.headers.set('cookie', `${languages.detection.cookie}=${language}`)
  /* The failure itself is needed: without the mark Nuxt would render `error.vue` instead. */
  Object.assign(request, { context: { nuxt: { '~rendering-error': true } } })
  const response = await renderer.fetch(request)
  const html = await response.text()
  /* Status 200 proves nothing: on the server the page could have rendered “please wait” or its own refusal. */
  if (!response.ok || !FIELD.test(html)) throw new Error(`в HTML нет поля ввода, код ${String(response.status)}`)
  return new HTMLRewriter().on('body', firstFrame).transform(html)
}

/* Each form once per language; without `@nuxtjs/i18n` there is one, and it has no name. */
const pages = new Map(
  forms.flatMap((path) =>
    Object.keys(languages?.each ?? { '': true }).map((language) => [
      language + path,
      storedPage(
        () => draw(path, language),
        (error) => {
          report(path, error)
        },
      ),
    ]),
  ),
)

const LANGUAGE = languages?.detection && new RegExp(`(?:^|;)\\s*${languages.detection.cookie}=([^;]*)`, 'u')
const familyOf = (language: string): string => language.split('-')[0]!
/** The one the module will take in the tab: a page drawn in another would keep its attributes when the app starts over it. */
function languageOf(headers: Headers): string {
  if (languages === undefined) return ''
  const { each, first, detection } = languages
  if (LANGUAGE === undefined) return first
  const chosen = LANGUAGE.exec(headers.get('cookie') ?? '')?.[1] ?? ''
  if (Object.hasOwn(each, chosen)) return chosen
  /* As the module matches them: each language of the browser in turn, the exact one first, then any of the same family. */
  const listed = Object.entries(each).map(([code, { language }]) => [code, language.toLowerCase()] as const)
  for (const [wanted] of (headers.get('accept-language') ?? '').toLowerCase().matchAll(/(?<=^|,)\s*[a-z][\w-]*/gu)) {
    const name = wanted.trim()
    const found =
      listed.find(([, language]) => language === name) ??
      listed.find(([, language]) => familyOf(language) === familyOf(name))
    if (found !== undefined) return found[0]
  }
  return detection?.fallback ?? first
}

let drawing = 0
/** The page for one request alone; `undefined` — too many at once, or it failed. */
async function drawOwn({ pathname, search }: URL, language: string): Promise<string | undefined> {
  if (drawing >= MAX_DRAWS) return undefined
  drawing += 1
  try {
    /* A draw is one synchronous stretch: without a turn of the loop the requests that came together would not be counted. */
    await new Promise<void>((resolve) => setImmediate(resolve))
    return await draw(pathname + search, language)
  } catch (error) {
    report(`${pathname}?…`, error)
    return undefined
  } finally {
    drawing -= 1
  }
}

async function formPage(url: URL, language: string): Promise<string | undefined> {
  if (!isDrawn(url)) return undefined
  const page = await pages.get(language + url.pathname)?.()
  if (page === undefined) return undefined
  return url.searchParams.has(SIGNED) ? patiently(drawOwn(url, language)) : page
}

/* 302, not 301: the browser would remember a permanent one, and a signed-in user would not get to their own pages. */
function toSignIn({ pathname, search }: URL, language: string): Response {
  /* The browser will come back for the form in a moment: even the first guest will not have to wait for it. */
  void pages.get(language + SIGN_IN_PATH)?.()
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
    const language = languageOf(req.headers)
    const html = await formPage(url, language)
    if (html !== undefined) return new Response(html, { headers: { 'content-type': 'text/html;charset=utf-8' } })
    const isNavigation = req.headers.get('accept')?.includes('text/html') === true
    /* `?error=` is how Better Auth brings back a refusal it has nobody else to tell: the words for it are in the project's own code in the tab. */
    const isRefusal = url.searchParams.has('error')
    if (isNavigation && !isRefusal && guests?.closed.test(url.pathname) && !guests.open.test(url.pathname))
      return toSignIn(url, language)
  }

  /* The browser renders the rest, the error too. With server-side rendering on, Nuxt would render it here:
     the project's `error.vue` does not expect that, and the guest would see it instead of the sign-in. For the
     same reason no data is left in the shell either: that error is in it. */
  context.nuxt = { ...context.nuxt, noSSR: true }
  const shell = await renderer.fetch(req)
  return shell.ok ? shell : withoutData(shell)
})
