import { printableLine } from '../sentry/runtime/utils/server-text.ts'

type CaptureError = (error: Error, context: { tags: string[] }) => unknown

/**
 * Необработанная ошибка процесса, как у входа Nitro: идёт в журнал и в хук `error` (оттуда её берёт Sentry), а процесс живёт. Печатает мимо
 * консоли, поэтому чистит запись сама: одна строка без секретов.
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
