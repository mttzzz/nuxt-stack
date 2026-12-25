/* ВХОД ПОРТАЛА — плагин Better Auth, а не обёртка над `betterAuth`: конфиг остаётся конфигом проекта, и типы его плагинов не теряются.

   Вкладка зовёт четыре–шесть ручек, а Better Auth с плагинами отвечает на полсотни, и новая версия приносит ещё. Поэтому снаружи отвечает
   только названное. */

import type { BetterAuthOptions, BetterAuthPlugin } from 'better-auth'
import { createAuthMiddleware, getEndpoints } from 'better-auth/api'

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
   * Позвали закрытое; один раз на каждый адрес. Без неё о ручке Better Auth говорит `warn` (это issue в Sentry): её кто-то ждёт, и в `open` она
   * забыта. Об адресе, которого у Better Auth нет, — строка в журнале. Ручка с параметром названа шаблоном (`/reset-password/:token`).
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

/**
 * Плагин Better Auth для портала: снаружи отвечают вход и ручки из `open`. Внутри — предел писем с кодом, отказ незнакомому адресу и адрес
 * клиента за шлюзом. Стоит первым в `plugins`; хук `before` самого проекта идёт раньше него.
 */
export function portal({ open = [], codeQuota, unknownEmail = 'refuse', onClosed }: PortalOptions = {}) {
  const opened = [...SIGN_IN_PATHS, ...open]
  const quota = createCodeQuota(codeQuota)
  const reported = new Set<string>()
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
      if (!reported.has(name) && (endpoint !== undefined || reported.size < MAX_UNKNOWN)) {
        reported.add(name)
        if (onClosed) onClosed(name)
        else if (endpoint === undefined) logger.info(`у Better Auth нет такого адреса: ${name}`)
        else logger.warn(`ручка Better Auth закрыта, а её зовут: ${name}`)
      }
      return { response: new Response(null, { status: 404 }) }
    },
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
async function hasDocument({ handler, $context }: PortalAuth, path: string): Promise<boolean> {
  /* Без `baseURL` в настройках Better Auth берёт адрес из запроса. */
  const base = (await $context).baseURL || 'http://localhost/api/auth'
  const answers = await Promise.all([`${base}${path}`, new URL(path, base)].map((url) => handler(new Request(url))))
  return answers.some(({ status }) => status !== 404)
}

/**
 * Для теста: что отвечает снаружи у экземпляра с `portal()`, по алфавиту. Запись `open`, которая ничего не открывает, — ошибка: опечатка
 * иначе видна только на проде.
 */
export async function openPaths(auth: PortalAuth): Promise<string[]> {
  const { plugins = [], disabledPaths = [] } = auth.options
  const plugin = plugins.find(({ id }) => id === PORTAL_ID)
  if (plugin === undefined) throw new Error('[nuxt-stack] openPaths: в plugins нет portal()')
  const open: string[] = plugin.options?.open
  const endpoints = httpPaths(auth.api).filter((path) => !disabledPaths.includes(path))
  const found = await Promise.all(
    open.map(async (entry) => {
      const paths = endpoints.filter((path) => fits(entry, path))
      if (paths.length > 0) return paths
      return endpoints.some((path) => fits(path, entry)) || (await hasDocument(auth, entry)) ? [entry] : []
    }),
  )
  const idle = open.filter((_, index) => found[index]?.length === 0)
  if (idle.length > 0)
    throw new Error(`[nuxt-stack] portal({ open }): таких ручек у Better Auth нет: ${idle.join(', ')}`)
  const signIn = endpoints.filter((path) => SIGN_IN_PATHS.includes(path))
  return [...new Set([...signIn, ...found.flat()])].toSorted()
}
