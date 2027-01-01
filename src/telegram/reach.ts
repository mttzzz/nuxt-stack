/* WHO MAY WRITE TO TELEGRAM: a deployed server, and a test that has put its own function in place of `fetch`. Neither a token nor a
   production build is a sign of the first: a build tried out in a development copy finds a real token in its environment. */

import { createLogger } from '../sentry/runtime/logger.ts'
import { isDeployed } from '../server/deployed.ts'

/* Both halves are needed. The bundler writes "production" over `process.env.NODE_ENV`, so for a built server this is `false` whatever its
   environment says: there `fetch` may be wrapped by anybody. And a test that has forgotten its fake reaches nobody. */
const isFaked = (): boolean =>
  process.env.NODE_ENV === 'test' &&
  ('mock' in fetch || !Function.prototype.toString.call(fetch).includes('[native code]'))

let isTold = false

/** `false` is logged once a process, not once a message. */
export function mayWrite(): boolean {
  if (isDeployed(process.env) || isFaked()) return true
  if (!isTold) createLogger('telegram').info('сервер не развёрнут (isDeployed): в Telegram никому не пишем')
  isTold = true
  return false
}
