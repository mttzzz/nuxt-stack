/* PORTAL SIGN-IN is a Better Auth plugin, not a wrapper around `betterAuth`: the config stays the project's
   config, and the types of its plugins are not lost.

   A tab calls four to six endpoints, while Better Auth with plugins answers on about fifty, and a new version
   brings more. So from outside only what is named answers. */

import { withScope } from '@sentry/bun'
import type { BetterAuthOptions, BetterAuthPlugin } from 'better-auth'
import { createAuthMiddleware, getEndpoints } from 'better-auth/api'

import { type Fields, isFields } from '../errors/fields.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { clientAddressOptions } from './client-address.ts'
import { type CodeQuotaOptions, createCodeQuota } from './code-quota.ts'
import { SEND_CODE_PATH } from './code-request.ts'
import { refuseUnknownEmail } from './known-email.ts'
import { endLostVisit, VISIT_END_PATH } from './lost-visit.ts'
import { rethrowSessionReadFailure } from './session-read-failure.ts'

const PORTAL_ID = 'nuxt-stack-portal'
/** What a tab of any portal calls. */
const SIGN_IN_PATHS = ['/get-session', '/sign-out', SEND_CODE_PATH, '/sign-in/email-otp']
/* We remember no more foreign addresses than this: anyone can send them. */
const MAX_UNKNOWN = 100
/* The app knows one portal address and reads the rest from the OAuth document. It will call a closed one of these
   three anyway: the connection will break, and access that the person revoked will stay alive. */
const CALLED_BY_APP = ['authorization_endpoint', 'token_endpoint', 'revocation_endpoint']

const logger = createLogger('sign-in')

export interface PortalOptions {
  /**
   * Better Auth endpoints open in addition to sign-in: `/admin/impersonate-user`, OAuth addresses. `:name` is any
   * single path segment. The rest answer 404 with no body, and an endpoint of a new plugin or a new version will
   * not open by itself. This does not affect server-side `auth.api.*` calls.
   */
  open?: readonly string[]
  codeQuota?: CodeQuotaOptions
  /** `allow`: an unknown address is not refused: registration is open or the list of addresses is a secret. */
  unknownEmail?: 'refuse' | 'allow'
  /**
   * A closed endpoint was called; fires once per address. Without it, an endpoint that the portal's own page
   * calls is reported by `warn` (that is an issue in Sentry): it was forgotten in `open`. The rest (scanners,
   * checks, third-party programs) are named by a log line. An endpoint with a parameter is named by its pattern
   * (`/reset-password/:token`).
   */
  onClosed?: (path: string) => void
}

function fits(pattern: string, path: string): boolean {
  const parts = path.split('/')
  const names = pattern.split('/')
  return names.length === parts.length && names.every((name, index) => name === parts[index] || name.startsWith(':'))
}

/* Same as in Better Auth itself: without `basePath` and trailing slashes, and outside `basePath` the whole path. */
function pathOf(url: string, baseURL: string): string {
  const path = new URL(url).pathname.replace(/\/+$/u, '')
  const base = new URL(baseURL).pathname.replace(/\/+$/u, '')
  return path.startsWith(`${base}/`) ? path.slice(base.length) : path
}

/** Endpoints a request from outside can reach: the Better Auth router does not mount server-only ones. */
function httpPaths(api: object): string[] {
  const endpoints: { path?: string; options?: { metadata?: { SERVER_ONLY?: boolean } } }[] = Object.values(api)
  return endpoints.flatMap(({ path, options }) =>
    path === undefined || options?.metadata?.SERVER_ONLY === true ? [] : [path],
  )
}

/* The browser sets this header, and a page cannot forge it. */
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

/** The read of a session that is gone does not take its cookie away. The tab may ask with the cookie of a visit that has just ended («enter as»),
 *  and the late answer would erase the administrator's own one, set meanwhile. A dead cookie opens nothing, and the next sign-in replaces it.
 *  The cached session goes as before: it would still open. */
function keepToken(headers: Headers | undefined, name: string): void {
  const cookies = headers?.getSetCookie() ?? []
  const kept = cookies.filter((cookie) => !cookie.startsWith(`${name}=;`))
  if (kept.length === cookies.length) return
  headers!.delete('set-cookie')
  for (const cookie of kept) headers!.append('set-cookie', cookie)
}

/* An issue per endpoint: they all share one call site, and a second one would get lost in the closed issue of the first. */
function reportForgotten(name: string): void {
  withScope((scope) => {
    scope.setFingerprint(['{{ default }}', name])
    logger.warn(`страница зовёт закрытую ручку Better Auth: ${name}`)
  })
}

/**
 * Better Auth plugin for a portal: from outside, only sign-in and the endpoints in `open` respond.
 * Inside: the limit on code emails, refusal of an unknown address, and the client address behind the
 * gateway. Goes first in `plugins`; the project's own `before` hook runs before it.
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
      /* Better Auth concatenates the lists, so nothing is added to the project's own setting. */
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
    /* The general Better Auth limit is per address, that is, per whole office, and only a pause lifts it:
       a colleague's tab would open with a white screen. Any portal endpoint reads the same session with no
       limit. The number is the largest that fits in the database, if the project keeps the counter there. */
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
        {
          matcher: ({ path }) => path === VISIT_END_PATH,
          handler: createAuthMiddleware(endLostVisit),
        },
      ],
      after: [
        {
          /* Only answers over HTTP: the server compares tokens itself and reads them through `auth.api.*`. */
          matcher: ({ request }) => request !== undefined,
          handler: createAuthMiddleware(async ({ context }) => withoutToken(context.returned)),
        },
        {
          matcher: ({ path }) => path === '/get-session',
          handler: createAuthMiddleware(async ({ context }) => {
            keepToken(context.responseHeaders, context.authCookies.sessionToken.name)
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin
}

/** The project's `betterAuth` instance. */
export interface PortalAuth {
  handler: (request: Request) => Promise<Response>
  api: object
  options: Pick<BetterAuthOptions, 'plugins' | 'disabledPaths'>
  $context: Promise<{ baseURL: string }>
}

/* OAuth metadata is served not by endpoints but by plugins, and at the domain root too:
   only the response shows whether an address has a document. */
async function documentAt({ handler }: PortalAuth, base: string, path: string): Promise<Fields | undefined> {
  const answers = await Promise.all([`${base}${path}`, new URL(path, base)].map((url) => handler(new Request(url))))
  const found = answers.find(({ status }) => status !== 404)
  if (found === undefined) return undefined
  const body: unknown = await found.json().catch(() => undefined)
  return isFields(body) ? body : {}
}

/**
 * For a test: what responds from outside on an instance with `portal()`, in alphabetical order. It is an
 * error if an `open` entry opens nothing, or if an application connection is going to lack something:
 * otherwise both show up only in production.
 */
export async function openPaths(auth: PortalAuth): Promise<string[]> {
  /* A sign-in that fails to start answers nothing at all to outside requests.
     Without `baseURL` in the settings, Better Auth takes the address from the request. */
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
