import { createResolver, defineNuxtModule, getNitroVersion } from '@nuxt/kit'

import { setupAccess, setupSignInReturn } from './access/setup.ts'
import type { AccessOptions } from './access/types.ts'
import { setupAvatars } from './avatars/setup.ts'
import { setupInterface } from './defaults/interface.ts'
import { setupMobile } from './defaults/mobile.ts'
import { defaultsDependencies, setupDefaults } from './defaults/setup.ts'
import { setupDeployGuard } from './deploy-guard/setup.ts'
import type { DeployGuardOptions } from './deploy-guard/types.ts'
import { setupFetch } from './errors/setup.ts'
import { HINTS_BY_DEFAULT, setupHints } from './hints/setup.ts'
import { setupKeep } from './keep/setup.ts'
import type { KeepParts } from './keep/types.ts'
import { type OpenPages, setupOpenPages } from './open-pages/setup.ts'
import { setupReadNotice } from './query/setup.ts'
import { setupRealtime } from './realtime/setup.ts'
import { setupSentry } from './sentry/setup.ts'
import type { PublicSentryConfig, SentryOptions } from './sentry/types.ts'
import { setupBootCheck } from './server/boot-check.ts'
import { setupHeaders, setupSearch, setupServer } from './server/setup.ts'
import type { HeadersOptions, ServerOptions } from './server/types.ts'
import { setupTelegram } from './telegram/link/setup.ts'
import { isStandBuild, RELAY, setupStand } from './test/stack/setup.ts'
import { setupVersion, type VersionOptions } from './version/setup.ts'
import { setupUnknownApi } from './version/unknown-api.ts'
import { relayLimit, setupChatWords, setupVoice, type VoiceModuleOptions } from './voice/setup.ts'
import { setupWords } from './words/setup.ts'

export type { AccessOptions } from './access/types.ts'
export type { DeployGuardOptions } from './deploy-guard/types.ts'
export type { SentryOptions } from './sentry/types.ts'
export type { HeadersOptions, ServerOptions } from './server/types.ts'
export type { VersionOptions } from './version/setup.ts'
export type { VoiceModuleOptions } from './voice/setup.ts'

export interface ModuleOptions {
  /** Server and browser errors to Sentry. `false` means a project without Sentry. */
  sentry: SentryOptions | false
  /** A tab survives a rollout and a CDN failure. */
  deployGuard?: DeployGuardOptions | false
  /** Custom Bun entry: connection idle time, socket limits, in-flight request count. Requires the `bun` preset. */
  server?: ServerOptions | false
  /** Environment variables without which a production build in the cluster does not start: the rollout
   *  stops, and the log names all the missing ones in one go. */
  requiredEnv?: readonly string[]
  /** Security headers on every response. `false` — without them. */
  headers?: HeadersOptions | false
  /** Whether search engines see the site: `false` — `X-Robots-Tag: noindex` on every response and the
   *  package's `robots.txt`, a list of paths — only these pages are visible, `true` — the whole site. The
   *  project must answer: without an answer there is no ban, and the `search` guard goes red. */
  search?: boolean | readonly `/${string}`[]
  /** `<Can>`, `<Cannot>`, page gate by `definePageMeta({ ability })` and the session request along with the HTML. Off by default. */
  access?: true | AccessOptions | false
  /** Own polling for a new build instead of Nuxt's, a full load on navigation, the notice «Вышла новая версия» on Nuxt UI and `useNewVersion`.
   *  `{ notice: false }` — without the notice, `false` — all of this is up to the project. */
  version?: VersionOptions | false
  /** A reload of the page brings back what was typed in a form, the window over a record and the place in what scrolls. `false` — nothing is
   *  kept; `{ forms: false }` leaves out plain forms, `{ edits: false }` `useEditForm`, `{ scroll: false }` the place. See `docs/forms.md`. */
  keep?: false | KeepParts
  /** The Nuxt UI shell and windows do not go under the keyboard or the phone's notch. `false` — the project maintains the insets itself. */
  mobile?: false
  /** Where the browser draws classic scrollbars, thumbs over the content replace them and take no room. `false` — the thin native bars. */
  scrollbar?: false
  /** A button or a link of a bare icon says its `aria-label` in a tooltip, and anything with `data-hint` its words. See `docs/interface.md`. */
  hints?: boolean
  /** An unknown `/api/**` — JSON 404 `ROUTE_NOT_FOUND` instead of the app page. `false` — turn off. */
  unknownApi?: false
  /** Public pages rendered by the server: `'document'` — ready HTML without a single script, `'form'` — a form in the HTML, with the app
   *  starting on top of it. The rest are SPA, as before. */
  openPages?: OpenPages
  /** Keep `$fetch` retries, as in ofetch. Without this option the module sets `retry: 0`. */
  keepFetchRetry?: boolean
  /** «Что нового» from news files and the chat with the team: needs `server/voice.ts` with `defineVoice`. See `docs/voice.md`. */
  voice?: VoiceModuleOptions | false
  /** Pictures of people, kept in Postgres: needs `server/avatars.ts` with `defineAvatars`. See `docs/avatars.md`. */
  avatars?: boolean
  /** A person connects their own Telegram: needs `server/telegram.ts` with `defineTelegramLink`. See `docs/telegram.md`. */
  telegram?: boolean
  /** Live messages through the gate in front of Centrifugo: needs `server/realtime.ts` with `defineRealtime`. See `docs/realtime.md`. */
  realtime?: boolean
  /** The styles of `/profile/board`, the one page of a person. See `docs/profile.md`. */
  profile?: boolean
}

export default defineNuxtModule<ModuleOptions>({
  meta: {
    name: '@mttzzz/nuxt-stack',
    configKey: 'stack',
    /* The package's server code is written for Nitro 3: it does not need the h3 v1 wrappers. */
    compatibility: { nuxt: '>=4.7.1', server: 'nitro3' },
  },
  moduleDependencies: defaultsDependencies,
  setup(options, nuxt) {
    /* On a mismatch `meta.compatibility` only disables the module with a warning — the project would silently be left without Sentry. */
    if (getNitroVersion(nuxt) !== 3) {
      throw new Error('[nuxt-stack] нужен Nitro 3: добавьте `nitro` в dependencies проекта')
    }
    if (options.sentry === undefined) {
      throw new Error('[nuxt-stack] не задан `stack.sentry`: настройки Sentry или false')
    }
    setupDefaults(nuxt)
    setupWords(nuxt)
    const hasHints = options.hints ?? HINTS_BY_DEFAULT
    setupInterface(nuxt, {
      hasThumbs: options.scrollbar !== false,
      without: (['avatars', 'voice', 'profile', 'hints'] as const).filter((part) => {
        if (part === 'hints') return !hasHints
        /* The head of the profile draws the pictures of people, with `stack.avatars` or without. */
        return !options[part] && !(part === 'avatars' && options.profile)
      }),
    })
    if (hasHints) setupHints(nuxt)
    /* The chat tile of the profile is all that asks for `/voice` and its dependencies. */
    nuxt.options.alias['#nuxt-stack/profile-chat'] = createResolver(import.meta.url).resolve(
      options.voice ? './profile/chat-tile.vue' : './profile/chat-none.ts',
    )
    setupChatWords(options.voice ? options.voice.chat : undefined, nuxt)
    setupReadNotice(nuxt)
    setupKeep(nuxt, options.keep, options.version !== false)
    if (options.mobile !== false) setupMobile(nuxt)
    if (options.headers !== false) setupHeaders(options.headers ?? {}, nuxt)
    if (options.search !== undefined && options.search !== true) setupSearch(options.search || [], nuxt)
    /* Sentry goes first: its error hook must be in place before any code that can crash. */
    if (options.sentry !== false) setupSentry(options.sentry, nuxt)
    /* After Sentry: a refusal to start is reported there too. */
    if (options.requiredEnv !== undefined) setupBootCheck(options.requiredEnv, nuxt)
    if (options.deployGuard !== false) setupDeployGuard(options.deployGuard ?? {}, nuxt)
    if (!options.keepFetchRetry) setupFetch(nuxt)
    if (options.version !== false) setupVersion(nuxt, options.version)
    if (options.unknownApi !== false) setupUnknownApi(nuxt)
    if (options.server !== false) {
      const server = options.server ?? {}
      const relay = options.voice ? relayLimit(nuxt.options.app.baseURL) : {}
      setupServer(
        { ...server, bodyLimitsMb: { ...relay, ...server.bodyLimitsMb } },
        nuxt,
        options.realtime && isStandBuild() ? RELAY : undefined,
      )
    }
    if (options.openPages !== undefined) setupOpenPages(options.openPages, Boolean(options.access), nuxt)
    setupSignInReturn()
    if (options.access) setupAccess(options.access === true ? {} : options.access, nuxt)
    if (options.voice) setupVoice(options.voice, options.sentry ? options.sentry.project : undefined, nuxt)
    if (options.avatars) setupAvatars(nuxt)
    if (options.telegram) setupTelegram(nuxt)
    if (options.realtime) {
      setupRealtime(
        nuxt,
        (['voice', 'telegram'] as const).filter((part) => options[part]),
      )
      if (isStandBuild()) setupStand(nuxt)
    }
  },
})

declare module 'nuxt/schema' {
  interface PublicRuntimeConfig {
    sentry?: PublicSentryConfig
  }
}
