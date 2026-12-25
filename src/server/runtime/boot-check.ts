import { requiredEnv } from '#nuxt-stack/boot-check'

import { isDeployed } from '../deployed.ts'

/* РАНЬШЕ КОДА ПРИЛОЖЕНИЯ, отдельным входом сборки (../boot-check.ts). Плагин Nitro опоздал бы: модуль базы без адреса бросает уже при импорте, и
   вместо всего списка журнал назвал бы одну переменную. Брошенное здесь печатает и отправляет Sentry, он же завершает процесс с ошибкой: под
   не станет готовым, выкатка встанет, а прежние поды работают. */

/* Через `globalThis`: `process.env.NODE_ENV` сборщик заменил бы на "production". */
const { env } = globalThis.process

if (isDeployed(env)) {
  const missing = requiredEnv.filter((name) => !env[name]?.trim())
  if (env.NODE_ENV !== 'production') missing.unshift('NODE_ENV=production')
  if (missing.length > 0) throw new Error(`[nuxt-stack] сервер не стартует, в окружении нет: ${missing.join(', ')}`)
}
