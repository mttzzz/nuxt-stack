import type { Exception, Mechanism } from '@sentry/core'

import type { Problem } from './outlet.ts'

/** A thrown non-exception is described in the same words as the SDK's: projects write `additionalIgnorePatterns` against them. */
export function describeNonError({ thrown, frame }: Problem, mechanism: Mechanism): Exception {
  const isRejection = mechanism.type.endsWith('rejection')
  const what = isRejection ? 'promise rejection' : 'exception'
  let value: string
  let synthetic = true
  if (typeof thrown === 'object' && thrown !== null) {
    const keys = Object.keys(thrown)
    keys.sort()
    value = `Object captured as ${what} with keys: ${keys.join(', ') || '[object has no keys]'}`
  } else if (isRejection) {
    value = `Non-Error ${what} captured with value: ${String(thrown)}`
    synthetic = false
  } else value = String(thrown)
  return {
    type: isRejection ? 'UnhandledRejection' : 'Error',
    value,
    mechanism: { ...mechanism, synthetic },
    stacktrace: frame && { frames: [frame] },
  }
}
