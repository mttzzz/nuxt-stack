import { isDatabaseQueryFailure } from '../postgres/errors.ts'
import { rootCauseMessage } from '../postgres/root-cause.ts'
import type { Logger } from '../sentry/runtime/logger.ts'

/* BETTER AUTH LOG. Better Auth catches exceptions of its own endpoints and hooks itself and only writes them
   to the log: they do not reach the Nitro error hook, and without this handler Sentry would not learn of them.
   The logger's warn and error are Sentry events, so expected outcomes are lowered to info. The anchors are
   narrow: everything else goes at its own level. */

export type BetterAuthLogHandler = (
  level: 'debug' | 'info' | 'warn' | 'error',
  message: string,
  ...args: unknown[]
) => void

/* Written once per process lifetime, on the first request that bypasses the gateway (pod probe): so this happens after every rollout. */
const RATE_LIMIT_IP_WARNING = 'Rate limiting could not determine a client IP'

/* Session read failure. While the database is not responding, it comes on every request, and the project reports the outage itself. */
const SESSION_READ_FAILURE = 'INTERNAL_SERVER_ERROR'

const REFUSED_ADDRESS = /^Invalid (?:origin|\w+URL): (?<address>.+)$/su

/* The sign-in method is disabled, but Better Auth has the endpoint anyway, and any scanner knocks on it; this is
   also where navigations from other sites and callbacks "from the provider" with a made-up `state` come from.
   The client has already received a 4xx or an error page, and the project has nothing to fix. */
const REFUSED_REQUESTS: readonly string[] = [
  'Email and password is not enabled',
  "Verification email isn't enabled",
  "Reset password isn't enabled",
  'Provider not found',
  'Provider does not support id token verification',
  'INVALID_CALLBACK_REQUEST',
  'State not found',
  'Blocked cross-site navigation login attempt',
  'Use the /email-otp/request-email-change endpoint',
  'Change email with OTP is disabled',
  'Change email is disabled',
  'Delete user is disabled',
  'Email is the same',
]

/* This text comes both with a bad `state` and with a failure of the parsing itself, e.g. of the database:
   only the error class tells them apart. */
const STATE_FAILURE = 'Failed to parse state'
const isRefusedState = (error: unknown): boolean => error instanceof Error && error.name === 'BetterAuthError'

/* The refusal text comes from the client, the failure reason from the driver: the length of both is unlimited. */
const MAX_CHARS = 200

export function createBetterAuthLogHandler({
  logger,
  publicOrigin,
}: {
  logger: Logger
  /** Public address of the application (`https://example.com`). */
  publicOrigin: string
}): BetterAuthLogHandler {
  const { origin } = new URL(publicOrigin)
  return (level, message, ...args) => {
    if (level === 'warn' && message.startsWith(RATE_LIMIT_IP_WARNING)) {
      logger.info(message, ...args)
      return
    }
    if (level === 'error') {
      /* A foreign Origin or return address was sent by the client, and 403 is the expected response. A refusal to our own
         address stays an error: it means the configuration diverged from it, and nobody can sign in. */
      const refused = REFUSED_ADDRESS.exec(message)?.groups?.address
      if (refused !== undefined && URL.parse(refused)?.origin !== origin) {
        logger.info(message.slice(0, MAX_CHARS))
        return
      }
      if (
        REFUSED_REQUESTS.some((text) => message.startsWith(text)) ||
        (message === STATE_FAILURE && isRefusedState(args[0]))
      ) {
        logger.info(`отказ: ${message.slice(0, MAX_CHARS)}`)
        return
      }
      const failure = message === SESSION_READ_FAILURE ? args.find(isDatabaseQueryFailure) : undefined
      if (failure !== undefined) {
        logger.info(`сбой базы при чтении сессии: ${rootCauseMessage(failure).slice(0, MAX_CHARS)}`)
        return
      }
    }
    logger[level](message, ...args)
  }
}
