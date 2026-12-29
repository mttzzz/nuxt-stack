/* THE POD'S OWN WORK. A request often sets it going, and it is not for that request alone: a look at the log, a run many wait for, a debt to
   the gate. In the context of the request it would carry the name of whoever came first into the reports of Sentry, a trace, and whatever
   the project keeps in an `AsyncLocalStorage`. */

import { AsyncLocalStorage } from 'node:async_hooks'

/** Runs the work where no request is: as it was when the server started, whose plugin loads this file. */
export const outside = AsyncLocalStorage.snapshot()

let report: (error: Error) => void = () => {}

/** The plugin says where the errors of the server go. */
export function reportTo(next: typeof report): void {
  report = next
}

/** An error that several people get. Each of their requests throws it too, but Sentry passes over what it has seen, so it stays nobody's. */
export const reportShared = (error: Error): void => outside(() => report(error))
