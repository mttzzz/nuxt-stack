import type { Event } from '@sentry/core'

import { isExpectedRefusal } from './expected-refusal.ts'
import { isForeignCode } from './foreign-code.ts'

/** An event the tab does not send: expected refusal or foreign code. `error`: original error; `documentUrls`: see `isForeignCode`. */
export function isUnwanted(event: Event, error: unknown, documentUrls: ReadonlySet<string>): boolean {
  /* The `source` tag is on logger events: the code reported such an error on purpose, and we must not decide for it. */
  return (event.tags?.source === undefined && isExpectedRefusal(error)) || isForeignCode(event, documentUrls)
}
