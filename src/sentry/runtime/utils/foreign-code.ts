import type { Event } from '@sentry/core'

/* ЧУЖОЙ КОД НА СТРАНИЦЕ: расширения и скрипты, которые браузер вставляет сам (перевод, автозаполнение). Текст у такой ошибки бывает
   любым, поэтому решает стек: ни одного кадра нашего бандла — не наша ошибка. */

/* Кадр расширения или кадр без файла: строкой `undefined` источник вставленного скрипта называет Chrome на iOS. */
const NOT_OURS = /^(?:(?:chrome|moz|safari(?:-web)?)-extension:.*|<anonymous>|undefined|\[native code\])?$/su

/* Тот же вставленный скрипт, когда стека нет вовсе: узнать его можно только по точному тексту. */
const STACKLESS_INJECTION = 'Error: La'

/** Адрес без query и hash: таким WebKit приписывает кадры вставленного скрипта документу. */
export function documentUrl(url: string): string {
  return url.replace(/[?#].*$/su, '')
}

/**
 * `documentUrls` — все адреса, которые носил документ: переход внутри SPA меняет адрес, а кадры остаются на том, где скрипт исполнился.
 * Своих скриптов в самом документе к этому моменту уже нет: они отрабатывают до старта приложения.
 */
export function isForeignCode(event: Event, documentUrls: ReadonlySet<string>): boolean {
  const values = event.exception?.values ?? []
  const frames = values.flatMap((value) => value.stacktrace?.frames ?? [])
  if (frames.length === 0) {
    return values.length > 0 && values.every(({ type, value }) => `${type}: ${value}` === STACKLESS_INJECTION)
  }
  return frames.every(({ filename = '' }) => NOT_OURS.test(filename) || documentUrls.has(documentUrl(filename)))
}
