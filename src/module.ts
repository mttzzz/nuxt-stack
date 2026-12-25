import { defineNuxtModule, getNitroVersion } from '@nuxt/kit'

import { setupAccess, setupSignInReturn } from './access/setup.ts'
import type { AccessOptions } from './access/types.ts'
import { setupInterface } from './defaults/interface.ts'
import { setupMobile } from './defaults/mobile.ts'
import { defaultsDependencies, setupDefaults } from './defaults/setup.ts'
import { setupDeployGuard } from './deploy-guard/setup.ts'
import type { DeployGuardOptions } from './deploy-guard/types.ts'
import { setupFetch } from './errors/setup.ts'
import { type OpenPages, setupOpenPages } from './open-pages/setup.ts'
import { setupReadNotice } from './query/setup.ts'
import { setupSentry } from './sentry/setup.ts'
import type { PublicSentryConfig, SentryOptions } from './sentry/types.ts'
import { setupBootCheck } from './server/boot-check.ts'
import { setupHeaders, setupSearch, setupServer } from './server/setup.ts'
import type { HeadersOptions, ServerOptions } from './server/types.ts'
import { setupVersion } from './version/setup.ts'
import { setupUnknownApi } from './version/unknown-api.ts'

export type { AccessOptions } from './access/types.ts'
export type { DeployGuardOptions } from './deploy-guard/types.ts'
export type { SentryOptions } from './sentry/types.ts'
export type { HeadersOptions, ServerOptions } from './server/types.ts'

export interface ModuleOptions {
  /** Ошибки сервера и браузера в Sentry. `false` — проект без Sentry. */
  sentry: SentryOptions | false
  /** Вкладка переживает выкатку и сбой CDN. */
  deployGuard?: DeployGuardOptions | false
  /** Свой вход Bun: простой соединений, лимиты сокета, счёт запросов в работе. Нужен пресет `bun`. */
  server?: ServerOptions | false
  /** Переменные окружения, без которых прод-сборка в кластере не стартует: выкатка встаёт, и журнал называет все недостающие разом. */
  requiredEnv?: readonly string[]
  /** Защитные заголовки каждого ответа. `false` — без них. */
  headers?: HeadersOptions | false
  /** Виден ли сайт поисковикам: `false` — `X-Robots-Tag: noindex` на каждом ответе и `robots.txt` пакета, список путей — видны только эти
   *  страницы, `true` — весь. Ответить обязан проект: без ответа запрета нет, а гард `search` краснеет. */
  search?: boolean | readonly `/${string}`[]
  /** `<Can>`, `<Cannot>`, гейт страниц по `definePageMeta({ ability })` и запрос сессии вместе с HTML. По умолчанию выключены. */
  access?: true | AccessOptions | false
  /** Свой опрос новой сборки вместо опроса Nuxt, полная загрузка на переходе и `useNewVersion`. `false` — всё это за проектом. */
  version?: false
  /** Каркас и окна Nuxt UI не уходят под клавиатуру и вырез телефона. `false` — отступы держит сам проект. */
  mobile?: false
  /** Неизвестный `/api/**` — JSON 404 `ROUTE_NOT_FOUND` вместо страницы приложения. `false` — выключить. */
  unknownApi?: false
  /** Открытые страницы, которые рисует сервер: `'document'` — готовый HTML без единого скрипта, `'form'` — форма в HTML, а приложение
   *  запускается поверх. Остальные — SPA, как и были. */
  openPages?: OpenPages
  /** Оставить повторы `$fetch`, как у ofetch. Без настройки модуль ставит `retry: 0`. */
  keepFetchRetry?: boolean
}

export default defineNuxtModule<ModuleOptions>({
  meta: {
    name: '@mttzzz/nuxt-stack',
    configKey: 'stack',
    /* Серверный код пакета написан под Nitro 3: обёртки h3 v1 ему не нужны. */
    compatibility: { nuxt: '>=4.7.1', server: 'nitro3' },
  },
  moduleDependencies: defaultsDependencies,
  setup(options, nuxt) {
    /* `meta.compatibility` при несовпадении лишь отключает модуль с предупреждением — проект молча остался бы без Sentry. */
    if (getNitroVersion(nuxt) !== 3) {
      throw new Error('[nuxt-stack] нужен Nitro 3: добавьте `nitro` в dependencies проекта')
    }
    if (options.sentry === undefined) {
      throw new Error('[nuxt-stack] не задан `stack.sentry`: настройки Sentry или false')
    }
    setupDefaults(nuxt)
    setupInterface(nuxt)
    setupReadNotice(nuxt)
    if (options.mobile !== false) setupMobile(nuxt)
    if (options.headers !== false) setupHeaders(options.headers ?? {}, nuxt)
    if (options.search !== undefined && options.search !== true) setupSearch(options.search || [], nuxt)
    /* Sentry — первым: его хук ошибок обязан стоять раньше любого кода, который может упасть. */
    if (options.sentry !== false) setupSentry(options.sentry, nuxt)
    /* После Sentry: отказ стартовать уходит и туда. */
    if (options.requiredEnv !== undefined) setupBootCheck(options.requiredEnv, nuxt)
    if (options.deployGuard !== false) setupDeployGuard(options.deployGuard ?? {}, nuxt)
    if (!options.keepFetchRetry) setupFetch(nuxt)
    if (options.version !== false) setupVersion(nuxt)
    if (options.unknownApi !== false) setupUnknownApi(nuxt)
    if (options.server !== false) setupServer(options.server ?? {}, nuxt)
    if (options.openPages !== undefined) setupOpenPages(options.openPages, Boolean(options.access), nuxt)
    setupSignInReturn()
    if (options.access) setupAccess(options.access === true ? {} : options.access, nuxt)
  },
})

declare module 'nuxt/schema' {
  interface PublicRuntimeConfig {
    sentry?: PublicSentryConfig
  }
}
