/* Маркер автоповтора в query документа. Ставит его inline-скрипт или клиентский плагин, читают двое: сервер отдаёт такой документ с
   ассетами со своего origin, а не с CDN (runtime/server/origin-retry.ts), а inline-скрипт знает, что автоповтор потрачен, и второго не
   делает. Значение — причина повтора: по ней повторы считают в логах шлюза. */
export const RETRY_MARKER = 'sdg-retry'

/** Есть ли маркер в `location.search`. Уходит литералом в ES5-скрипт. */
export const RETRY_MARKER_IN_SEARCH = /[?&]sdg-retry(?:=|&|$)/
