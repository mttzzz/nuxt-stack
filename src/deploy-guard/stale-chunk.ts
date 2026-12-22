/* Тексты сбоя ЗАГРУЗКИ чанка. Список закрытый: в то же событие `vite:preloadError` Vite шлёт и ошибки ИСПОЛНЕНИЯ загруженного
   модуля, а отличить их можно только по тексту. Ошибку исполнения перезагрузка не лечит, она обязана дойти до Vue и Sentry.
   Без флага `u`: шаблоны вшиваются литералами в ES5-скрипт (inline/dead-load.ts). */
export const STALE_CHUNK_PATTERNS: readonly RegExp[] = [
  /Failed to fetch dynamically imported module/i, // Chromium
  /error loading dynamically imported module/i, // Firefox
  /Importing a module script failed/i, // Safari
  /is not a valid JavaScript MIME type/i, // Safari: вместо файла пришёл HTML
  /Unable to preload CSS/i, // Vite: стиль чанка
]

export function isStaleChunkError(error: unknown): boolean {
  const text = String(error)
  return STALE_CHUNK_PATTERNS.some((pattern) => pattern.test(text))
}

/** Адрес упавшего файла из текста ошибки. Safari при 404 и обрыве сети его не называет — `undefined`. */
export function failedChunkUrl(error: unknown): string | undefined {
  return /https?:\/\/[^\s']+/.exec(String(error))?.[0]
}
