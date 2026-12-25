import { printableLine } from '../sentry/runtime/utils/server-text.ts'

type CaptureError = (error: Error, context: { tags: string[] }) => unknown

/**
 * An unhandled process error, as in the Nitro entry: it goes to the log and to the `error` hook (Sentry picks it up there), and the process
 * stays alive. It prints bypassing the console, so it sanitizes the record itself: a single line without secrets.
 */
export function captureProcessErrors(captureError: CaptureError): void {
  for (const type of ['unhandledRejection', 'uncaughtException'] as const) {
    process.on(type, (reason: unknown) => {
      const error = reason instanceof Error ? reason : new Error(String(reason))
      process.stderr.write(`${printableLine([`[${type}]`, error])}\n`)
      captureError(error, { tags: [type] })
    })
  }
}
