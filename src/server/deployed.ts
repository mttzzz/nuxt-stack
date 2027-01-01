/** The production build is running for people, not started for a check: only then does the package write to anybody
 *  (Telegram, mail to a server outside). Kubernetes sets the first variable in
 *  every pod, the others exist only where tests run: in the lane and on the test stand. Outside the cluster
 *  `SENTRY_DISABLED=0` indicates a rollout. */
export function isDeployed(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (env.SENTRY_DISABLED === '0') return true
  const isTest = env.HOSTSTACK_DB_BASE !== undefined || env.NUXT_TEST_MODE === '1' || env.NODE_ENV === 'test'
  return env.KUBERNETES_SERVICE_HOST !== undefined && !isTest
}
