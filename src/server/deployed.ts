/** Прод-сборка работает для людей, а не поднята ради проверки. Первую переменную Kubernetes ставит в каждый под, остальные есть только там,
 *  где идут тесты: в дорожке и на стенде. Вне кластера о выкатке говорит `SENTRY_DISABLED=0`. */
export function isDeployed(env: Readonly<Record<string, string | undefined>>): boolean {
  if (env.SENTRY_DISABLED === '0') return true
  const isTest = env.HOSTSTACK_DB_BASE !== undefined || env.NUXT_TEST_MODE === '1' || env.NODE_ENV === 'test'
  return env.KUBERNETES_SERVICE_HOST !== undefined && !isTest
}
