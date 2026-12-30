import { initWithoutDefaultIntegrations } from '@sentry/bun'

import { dsn, release } from '#nuxt-stack/sentry/config'
import { traceLinkIntegration } from '#nuxt-stack/sentry/trace-link'

import { isDeployed } from '../../../server/deployed.ts'
import { podDsn } from '../utils/dsn.ts'
import { installLineConsole } from '../utils/line-console.ts'
import { buildServerSentryOptions } from '../utils/server-options.ts'

/* THE SECOND ENTRY OF THE PRODUCTION BUILD, which runs before the application code (build/server-build.ts): the SDK gets to wrap
   `Bun.serve`, and a crash at startup gets into Sentry. There must be no project code here. */

/* Via `globalThis`: the bundler would replace `process.env.NODE_ENV` with "production", and a built server
   started in tests would send events. */
const { env } = globalThis.process

/* By default Bun keeps 10 frames, and the console wrapper takes up all of them: every line would have the same
   stack, that is, a single issue. */
Error.stackTraceLimit = 50

/* A production build is also run by hand and in a lane, to check it, and its errors would wake the owner of
   production. In a pod, though, it is production, even when NODE_ENV was forgotten: Sentry's silence would be
   the last thing anyone noticed. */
const deployed = isDeployed(env)
const isWanted = env.SENTRY_DISABLED !== '1'

if (env.NODE_ENV === 'production' || deployed) installLineConsole()

if (env.NODE_ENV === 'production' && isWanted && !deployed) {
  /* oxlint-disable-next-line no-console -- the package logger itself writes to Sentry, and we have to say that Sentry is absent */
  console.info('[nuxt-stack] Sentry выключен: это не выкатка в Kubernetes. Включить: SENTRY_DISABLED=0')
}

initWithoutDefaultIntegrations(
  buildServerSentryOptions({
    dsn: podDsn(env.SENTRY_DSN, dsn),
    release,
    enabled: isWanted && deployed,
    extraIntegrations: traceLinkIntegration === undefined ? [] : [traceLinkIntegration()],
  }),
)
