/* ВХОД ПОРТАЛА — плагин Better Auth, а не обёртка над `betterAuth`: конфиг остаётся конфигом проекта, и типы его плагинов не теряются.

   Вкладка зовёт четыре–шесть ручек, а Better Auth с плагинами отвечает на полсотни, и новая версия приносит ещё. Поэтому снаружи отвечает
   только названное. */

import { withScope } from '@sentry/bun'
import type { BetterAuthOptions, BetterAuthPlugin } from 'better-auth'
import { createAuthMiddleware, getEndpoints } from 'better-auth/api'

import { type Fields, isFields } from '../errors/fields.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { clientAddressOptions } from './client-address.ts'
import { type CodeQuotaOptions, createCodeQuota } from './code-quota.ts'
import { SEND_CODE_PATH } from './code-request.ts'
import { refuseUnknownEmail } from './known-email.ts'
import { rethrowSessionReadFailure } from './session-read-failure.ts'

const PORTAL_ID = 'nuxt-stack-portal'
/** Что зовёт вкладка любого портала. */
const SIGN_IN_PATHS = ['/get-session', '/sign-out', SEND_CODE_PATH, '/sign-in/email-otp']
/* Больше чужих адресов не помним: их присылает кто угодно. */
const MAX_UNKNOWN = 100
/* Приложение знает один адрес портала, остальное читает из документа OAuth. Закрытую из этих трёх оно всё равно позовёт: подключение
   оборвётся, а доступ, который человек отозвал, останется живым. */
const CALLED_BY_APP = ['authorization_endpoint', 'token_endpoint', 'revocation_endpoint']

const logger = createLogger('sign-in')

export interface PortalOptions {
  /**
   * Ручки Better Auth, открытые сверх входа: `/admin/impersonate-user`, адреса OAuth. `:имя` — любой один кусок пути. Остальные отвечают 404
   * без тела, и ручка нового плагина или новой версии сама не откроется. Серверным вызовам `auth.api.*` это не мешает.
   */
  open?: readonly string[]
  codeQuota?: CodeQuotaOptions
  /** `allow` — незнакомому адресу не отказывают: регистрация открыта или список адресов — тайна. */
  unknownEmail?: 'refuse' | 'allow'
  /**
   * Позвали закрытое; один раз на каждый адрес. Без неё о ручке, которую зовёт своя страница, говорит `warn` (это issue в Sentry): в `open` она
   * забыта. Остальных — сканеры, проверки, чужие программы — называет строка в журнале. Ручка с параметром названа шаблоном
   * (`/reset-password/:token`).
   */
  onClosed?: (path: string) => void
}

function fits(pattern: string, path: string): boolean {
  const parts = path.split('/')
  const names = pattern.split('/')
  return names.length === parts.length && names.every((name, index) => name === parts[index] || name.startsWith(':'))
}

/* Как у самого Better Auth: без `basePath` и слешей на конце, а вне `basePath` — путь целиком. */
function pathOf(url: string, baseURL: string): string {
  const path = new URL(url).pathname.replace(/\/+$/u, '')
  const base = new URL(baseURL).pathname.replace(/\/+$/u, '')
  return path.startsWith(`${base}/`) ? path.slice(base.length) : path
}

/** Ручки, до которых запрос снаружи дойдёт: серверные роутер Better Auth не подключает. */
function httpPaths(api: object): string[] {
  const endpoints: { path?: string; options?: { metadata?: { SERVER_ONLY?: boolean } } }[] = Object.values(api)
  return endpoints.flatMap(({ path, options }) =>
    path === undefined || options?.metadata?.SERVER_ONLY === true ? [] : [path],
  )
}

/* Заголовок ставит браузер, и подделать его страница не может. */
const isFromOwnPage = ({ headers }: Request): boolean => headers.get('sec-fetch-site') === 'same-origin'

function bare(row: Fields): Fields {
  if (typeof row.token !== 'string') return row
  const { token: _token, ...rest } = row
  return rest
}

/* The session token is what the HttpOnly cookie keeps from the scripts of the page. Better Auth answers it next to `user` (a sign-in),
   inside `session` (`/get-session`, impersonation) and in the rows of the session lists. A `token` with none of those around it is another
   one (the JWT of `/token`) and stays. */
function withoutToken(answer: unknown): unknown {
  if (Array.isArray(answer)) return answer.map(withoutToken)
  if (!isFields(answer)) return answer
  let cut = 'user' in answer || 'userId' in answer ? bare(answer) : answer
  if (isFields(cut.session)) cut = { ...cut, session: bare(cut.session) }
  if (Array.isArray(cut.sessions)) cut = { ...cut, sessions: cut.sessions.map(withoutToken) }
  return cut
}

/* Issue — на каждую ручку: место вызова у всех одно, и вторая потерялась бы в закрытой issue первой. */
function reportForgotten(name: string): void {
  withScope((scope) => {
    scope.setFingerprint(['{{ default }}', name])
    logger.warn(`страница зовёт закрытую ручку Better Auth: ${name}`)
  })
}

/**
 * Плагин Better Auth для портала: снаружи отвечают вход и ручки из `open`. Внутри — предел писем с кодом, отказ незнакомому адресу и адрес
 * клиента за шлюзом. Стоит первым в `plugins`; хук `before` самого проекта идёт раньше него.
 *
 * Answers over HTTP carry no session token; `auth.api.*` keeps it.
 */
export function portal({ open = [], codeQuota, unknownEmail = 'refuse', onClosed }: PortalOptions = {}) {
  const opened = [...SIGN_IN_PATHS, ...open]
  const quota = createCodeQuota(codeQuota)
  const closed = new Set<string>()
  const forgotten = new Set<string>()
  let endpoints: string[] | undefined

  return {
    id: PORTAL_ID,
    options: { open },
    init({ options }) {
      if (options.plugins?.[0]?.id !== PORTAL_ID) {
        throw new Error('[nuxt-stack] portal() — первым в plugins: плагин до него ответил бы и на то, чего нет в open')
      }
      /* Списки Better Auth складывает, поэтому к своей настройке проекта не добавляется ничего. */
      return options.advanced?.ipAddress ? {} : { options: { advanced: { ipAddress: clientAddressOptions } } }
    },
    async onRequest(request, context) {
      const path = pathOf(request.url, context.baseURL)
      if (opened.some((pattern) => fits(pattern, path))) return undefined
      endpoints ??= httpPaths(getEndpoints(context, context.options).api)
      const endpoint = endpoints.find((pattern) => fits(pattern, path))
      const name = endpoint ?? path
      const isForgotten = !onClosed && endpoint !== undefined && isFromOwnPage(request)
      const told = isForgotten ? forgotten : closed
      if (!told.has(name) && (endpoint !== undefined || told.size < MAX_UNKNOWN)) {
        told.add(name)
        if (onClosed) onClosed(name)
        else if (isForgotten) reportForgotten(name)
        else
          logger.info(
            `${endpoint === undefined ? 'у Better Auth нет такого адреса' : 'закрытая ручка Better Auth'}: ${name}`,
          )
      }
      return { response: new Response(null, { status: 404 }) }
    },
    /* Общий предел Better Auth — на адрес, то есть на весь офис, и снимает его только пауза: вкладка соседа открылась бы с белым экраном. Ту же
       сессию без предела читает любая ручка портала. Число — наибольшее, что поместится в базу, если счётчик проекта там. */
    rateLimit: [{ pathMatcher: (path) => path === '/get-session', window: 10, max: 2 ** 31 - 1 }],
    hooks: {
      before: [
        {
          matcher: ({ path }) => path === SEND_CODE_PATH,
          handler: createAuthMiddleware(async (context) => {
            await quota(context)
            if (unknownEmail === 'refuse') await refuseUnknownEmail(context).catch(rethrowSessionReadFailure)
          }),
        },
      ],
      after: [
        {
          /* Only answers over HTTP: the server compares tokens itself and reads them through `auth.api.*`. */
          matcher: ({ request }) => request !== undefined,
          handler: createAuthMiddleware(async ({ context }) => withoutToken(context.returned)),
        },
      ],
    },
  } satisfies BetterAuthPlugin
}

/** Экземпляр `betterAuth` проекта. */
export interface PortalAuth {
  handler: (request: Request) => Promise<Response>
  api: object
  options: Pick<BetterAuthOptions, 'plugins' | 'disabledPaths'>
  $context: Promise<{ baseURL: string }>
}

/* Метаданные OAuth отдают не ручки, а плагины, и в корне домена тоже: есть ли документ по адресу, видно только из ответа. */
async function documentAt({ handler }: PortalAuth, base: string, path: string): Promise<Fields | undefined> {
  const answers = await Promise.all([`${base}${path}`, new URL(path, base)].map((url) => handler(new Request(url))))
  const found = answers.find(({ status }) => status !== 404)
  if (found === undefined) return undefined
  const body: unknown = await found.json().catch(() => undefined)
  return isFields(body) ? body : {}
}

/**
 * Для теста: что отвечает снаружи у экземпляра с `portal()`, по алфавиту. Ошибка — запись `open`, которая ничего не открывает, и подключение
 * приложения, которому чего-то не хватит: и то и другое иначе видно только на проде.
 */
export async function openPaths(auth: PortalAuth): Promise<string[]> {
  /* Вход, который не запускается, снаружи не отвечает ничего. Без `baseURL` в настройках Better Auth берёт адрес из запроса. */
  const base = (await auth.$context).baseURL || 'http://localhost/api/auth'
  const { plugins = [], disabledPaths = [] } = auth.options
  const plugin = plugins.find(({ id }) => id === PORTAL_ID)
  if (plugin === undefined) throw new Error('[nuxt-stack] openPaths: в plugins нет portal()')
  const open: string[] = plugin.options?.open
  const endpoints = httpPaths(auth.api).filter((path) => !disabledPaths.includes(path))
  const documents: Fields[] = []
  const found = await Promise.all(
    open.map(async (entry) => {
      const paths = endpoints.filter((path) => fits(entry, path))
      if (paths.length > 0) return paths
      if (endpoints.some((path) => fits(path, entry))) return [entry]
      const document = await documentAt(auth, base, entry)
      if (document === undefined) return []
      documents.push(document)
      return [entry]
    }),
  )
  const idle = open.filter((_, index) => found[index]?.length === 0)
  if (idle.length > 0)
    throw new Error(`[nuxt-stack] portal({ open }): таких ручек у Better Auth нет: ${idle.join(', ')}`)

  const called = documents.flatMap((document) =>
    CALLED_BY_APP.flatMap((name) => (typeof document[name] === 'string' ? pathOf(document[name], base) : [])),
  )
  const closed = [...new Set(called)].filter((path) => !open.some((entry) => fits(entry, path)))
  if (closed.length > 0) {
    throw new Error(`[nuxt-stack] portal({ open }): документ OAuth называет закрытые ручки: ${closed.join(', ')}`)
  }
  if (called.length === 0 && open.includes('/oauth2/token')) {
    throw new Error('[nuxt-stack] portal({ open }): закрыт документ OAuth, без него приложение не найдёт /oauth2/token')
  }
  const signIn = endpoints.filter((path) => SIGN_IN_PATHS.includes(path))
  return [...new Set([...signIn, ...found.flat()])].toSorted()
}
