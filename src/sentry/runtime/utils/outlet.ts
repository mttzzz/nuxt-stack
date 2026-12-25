import type { Event, Mechanism, StackFrame } from '@sentry/core'

/* WHAT WAS NOTICED IN THE TAB. Everything the tab reports to Sentry passes through here: until the SDK loads,
   ../plugin.client.ts accumulates it, then ../sdk.client.ts takes it. Neither this module nor those that
   write to it have anything from `@sentry`: they ship in the first file of the page. */

export interface Problem {
  level: 'warning' | 'error'
  /** Who caught it, in the SDK's own names. Absent: application code reported it. */
  mechanism?: Mechanism
  /** What was thrown; for a logger or console line, the error among the arguments, if there is one. */
  thrown?: unknown
  /** The location named by the window: a thrown non-exception has no stack of its own. */
  frame?: StackFrame
  line?: Line
}

export interface Line {
  /** Absent: written bypassing the logger. */
  tag?: string
  message: string
  args: unknown[]
  /** An error whose stack starts at whoever wrote the line. */
  site: Error
}

export interface Noticed extends Problem {
  /** The same as a ready event, in case the SDK never arrives. Its time and address are those of the moment
   *  it was noticed: while the SDK loads, the user may have moved to another page. */
  event: Event & { timestamp: number; request: { url: string } }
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
