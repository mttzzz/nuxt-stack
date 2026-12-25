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

const isWanted = env.NODE_ENV === 'production' && env.SENTRY_DISABLED !== '1'
/* Прод-сборку запускают и руками, и в дорожке, чтобы проверить, а её ошибки будили бы хозяина прода. Первую переменную Kubernetes ставит в каждый
   под, вторая есть только там, где идут тесты. */
const isInCluster = env.KUBERNETES_SERVICE_HOST !== undefined && env.HOSTSTACK_DB_BASE === undefined
const isDeployed = isInCluster || env.SENTRY_DISABLED === '0'
if (isWanted && !isDeployed) {
  /* oxlint-disable-next-line no-console -- логгер пакета сам пишет в Sentry, а сказать надо, что его нет */
  console.info('[nuxt-stack] Sentry выключен: это не выкатка в Kubernetes. Включить: SENTRY_DISABLED=0')
}

initWithoutDefaultIntegrations(
  buildServerSentryOptions({
    dsn,
    release,
    enabled: isWanted && isDeployed,
    extraIntegrations: traceLinkIntegration === undefined ? [] : [traceLinkIntegration()],
  }),
)
