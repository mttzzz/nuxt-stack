import { defineNuxtModule, getNitroVersion } from '@nuxt/kit'

import { setupAccess } from './access/setup.ts'
import type { AccessOptions } from './access/types.ts'
import { setupDeployGuard } from './deploy-guard/setup.ts'
import type { DeployGuardOptions } from './deploy-guard/types.ts'
import { setupSentry } from './sentry/setup.ts'
import type { PublicSentryConfig, SentryOptions } from './sentry/types.ts'
import { setupServer } from './server/setup.ts'
import type { ServerOptions } from './server/types.ts'

export type { AccessOptions } from './access/types.ts'
export type { DeployGuardOptions } from './deploy-guard/types.ts'
export type { SentryOptions } from './sentry/types.ts'
export type { ServerOptions } from './server/types.ts'

export interface ModuleOptions {
  /** Ошибки сервера и браузера в Sentry. `false` — проект без Sentry. */
  sentry: SentryOptions | false
  /** Вкладка переживает выкатку и сбой CDN. */
  deployGuard?: DeployGuardOptions | false
  /** Свой вход Bun: простой соединений, лимиты сокета, счёт запросов в работе. Нужен пресет `bun`. */
  server?: ServerOptions | false
  /** `<Can>`, `<Cannot>` и гейт страниц по `definePageMeta({ ability })`. По умолчанию выключены. */
  access?: true | AccessOptions | false
}

export default defineNuxtModule<ModuleOptions>({
  meta: {
    name: '@mttzzz/nuxt-stack',
    configKey: 'stack',
    /* Серверный код пакета написан под Nitro 3: обёртки h3 v1 ему не нужны. */
    compatibility: { nuxt: '>=4.7.1', server: 'nitro3' },
  },
  setup(options, nuxt) {
    /* `meta.compatibility` при несовпадении лишь отключает модуль с предупреждением — проект молча остался бы без Sentry. */
    if (getNitroVersion(nuxt) !== 3) {
      throw new Error('[nuxt-stack] нужен Nitro 3: добавьте `nitro` в dependencies проекта')
    }
    if (options.sentry === undefined) {
      throw new Error('[nuxt-stack] не задан `stack.sentry`: настройки Sentry или false')
    }
    /* Sentry — первым: его хук ошибок обязан стоять раньше любого кода, который может упасть. */
    if (options.sentry !== false) setupSentry(options.sentry, nuxt)
    if (options.deployGuard !== false) setupDeployGuard(options.deployGuard ?? {}, nuxt)
    if (options.server !== false) setupServer(options.server ?? {}, nuxt)
    if (options.access) setupAccess(options.access === true ? {} : options.access, nuxt)
  },
})

declare module 'nuxt/schema' {
  interface PublicRuntimeConfig {
    sentry?: PublicSentryConfig
  }
}
