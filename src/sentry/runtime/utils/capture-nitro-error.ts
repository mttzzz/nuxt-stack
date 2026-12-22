import { captureException } from '@sentry/bun'

import { deliberateHttpError, isDeliberateRefusal, isUnhandledHttpError, thrownValue } from './http-error.ts'

/* Ошибки процесса шлёт сам SDK: он подписан на те же события раньше входа сервера. */
const PROCESS_TAGS: ReadonlySet<string> = new Set(['unhandledRejection', 'uncaughtException'])

/**
 * Хук `error` Nitro: без него SDK видит только падения процесса, а 5xx обработчиков до него не доходят. Не событие — намеренный 4xx и то,
 * что отсеял фильтр проекта. Адрес, метод и заголовки запроса добавляет сам SDK.
 */
export function captureNitroError(
  error: unknown,
  { tags }: { tags?: string[] },
  filter: (error: unknown) => boolean,
): void {
  if (tags?.some((tag) => PROCESS_TAGS.has(tag)) || isDeliberateRefusal(error) || !filter(error)) return

  /* `data` — только у намеренной ошибки, и только своя: у ошибки внешнего API это тело ответа, а в нём бывают персональные данные. */
  const deliberate = deliberateHttpError(error)
  const upstream: unknown = deliberate?.cause instanceof Error ? Reflect.get(deliberate.cause, 'data') : undefined
  const appData = deliberate?.data === upstream ? undefined : deliberate?.data

  captureException(isUnhandledHttpError(error) ? (thrownValue(error) ?? error) : error, {
    /* `synthetic` SDK ставит брошенному не-исключению, и заголовком issue стало бы имя функции вместо текста. */
    mechanism: { handled: false, type: 'nitro', synthetic: false },
    captureContext: { tags: { source: 'nitro-error-hook' }, extra: appData === undefined ? {} : { appData } },
  })
}
