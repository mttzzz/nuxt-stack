import type { Event } from '@sentry/core'

/**
 * Заголовок issue у событий без `Error`. SDK шлёт их исключением без типа с меткой `synthetic`, и сервер Sentry берёт заголовком имя
 * верхней функции стека вместо текста. Строка чужой консоли получает тип `console.<метод>`. У `captureMessage` — им пользуется и логгер —
 * стек переезжает в `threads`: заголовком становится само сообщение, а группировка идёт по тому же стеку. Меняет событие на месте.
 */
export function withReadableTitle<T extends Event>(event: T): T {
  const [value] = event.exception?.values ?? []
  if (value === undefined || value.type !== undefined || value.mechanism?.synthetic !== true) return event
  if (event.logger === 'console') {
    value.type = event.level === 'warning' ? 'console.warn' : `console.${event.level ?? 'log'}`
    value.mechanism.synthetic = false
    return event
  }
  if (value.stacktrace?.frames?.length) {
    event.threads = { values: [{ stacktrace: value.stacktrace, crashed: false, current: true }] }
  }
  delete event.exception
  return event
}
