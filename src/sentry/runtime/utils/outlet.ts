import type { Event, Mechanism, StackFrame } from '@sentry/core'

/* WHAT WAS NOTICED IN THE TAB. Everything the tab reports passes through here: ../plugin.client.ts takes it, watch.ts and the logger give. */

export interface Problem {
  level: 'warning' | 'error'
  /** Who caught it, in the names of the Sentry SDK. Absent: application code reported it. */
  mechanism?: Mechanism
  /** What was thrown; for a logger or console line, the error among the arguments, if there is one. */
  thrown?: unknown
  /** The location named by the window: a thrown non-exception has no stack of its own. */
  frame?: StackFrame
  line?: Line
  contexts?: Event['contexts']
}

export interface Line {
  /** Absent: written bypassing the logger. */
  tag?: string
  message: string
  args: unknown[]
  /** An error whose stack starts at whoever wrote the line. */
  site: Error
}

interface Outlet {
  /** Absent: Sentry is silent here: dev, test stand, disabled route. */
  take?: (problem: Problem) => void
  /** Prints bypassing those who listen to the console: the logger has already reported its own line. */
  print: (method: 'warn' | 'error', args: unknown[]) => void
}

export const outlet: Outlet = {
  print(method, args) {
    console[method](...args)
  },
}
