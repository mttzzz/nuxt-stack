/**
 * Ошибка, вместо которой Nuxt покажет свою страницу: `statusCode` и `fatal` он переносит из брошенного. Без `fatal` ошибка перехода по
 * ссылке пропала бы молча — RouterLink её глотает. Не `createError`: `nuxt/app` грузится только в сборке, а компоненты с `can` тестируют и
 * без неё.
 */
export function fatalError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode, fatal: true })
}
