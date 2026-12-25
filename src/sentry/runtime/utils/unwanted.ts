import type { Event } from '@sentry/core'

import { isExpectedRefusal } from './expected-refusal.ts'
import { isForeignCode } from './foreign-code.ts'

/** Событие, которое вкладка не отправляет: ожидаемый отказ или чужой код. `error` — исходная ошибка, `documentUrls` — см. `isForeignCode`. */
export function isUnwanted(event: Event, error: unknown, documentUrls: ReadonlySet<string>): boolean {
  /* Метка `source` — у событий логгера: о такой ошибке код сообщил намеренно, и решать за него нельзя. */
  return (event.tags?.source === undefined && isExpectedRefusal(error)) || isForeignCode(event, documentUrls)
}
