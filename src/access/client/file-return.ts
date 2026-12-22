/* ФАЙЛ ПОСЛЕ ВХОДА. Адрес `/api/…` открывает плагин пакета, когда следующая страница уже показана: пока переход самого браузера без
   ответа, WebKit обрывает всё, что вкладка грузит, и чанк этой страницы тоже. Без импортов: модуль едет во вход каждого приложения. */

let pending: string | undefined

export function openAfterPage(path: string): void {
  pending = path
}

export function dropPendingFile(): void {
  pending = undefined
}

export function openPendingFile(): void {
  const path = pending
  if (path === undefined) return
  pending = undefined
  globalThis.location.assign(path)
}
