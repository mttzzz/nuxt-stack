import { initWithoutDefaultIntegrations } from '@sentry/bun'

import { dsn, release } from '#nuxt-stack/sentry/config'
import { traceLinkIntegration } from '#nuxt-stack/sentry/trace-link'

import { installLineConsole } from '../utils/line-console.ts'
import { buildServerSentryOptions } from '../utils/server-options.ts'

/* ВТОРОЙ ВХОД ПРОД-СБОРКИ, который исполняется раньше кода приложения (build/server-build.ts): SDK успевает обернуть `Bun.serve`, а падение
   при старте — попасть в Sentry. Кода проекта здесь быть не должно. */

/* Через `globalThis`: `process.env.NODE_ENV` сборщик заменил бы на "production", и собранный сервер, поднятый в тестах, слал бы события. */
const { env } = globalThis.process

/* По умолчанию Bun хранит 10 кадров, и их целиком занимает обвязка консоли: у всех строк был бы один и тот же стек, то есть один issue. */
Error.stackTraceLimit = 50

if (env.NODE_ENV === 'production') installLineConsole()

initWithoutDefaultIntegrations(
  buildServerSentryOptions({
    dsn,
    release,
    enabled: env.NODE_ENV === 'production' && env.SENTRY_DISABLED !== '1',
    extraIntegrations: traceLinkIntegration === undefined ? [] : [traceLinkIntegration()],
  }),
)
