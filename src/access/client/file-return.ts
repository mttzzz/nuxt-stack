/* ФАЙЛ ПОСЛЕ ВХОДА. Адрес `/api/…` открывает плагин пакета, когда следующая страница уже показана: пока переход самого браузера без
   ответа, WebKit обрывает всё, что вкладка грузит, и чанк этой страницы тоже. Без импортов: модуль едет во вход каждого приложения. */

/** Новый объект на каждый уход со входа: по нему плагин отличает, чей переход дошёл. */
export interface PendingFile {
  readonly path: string
}

let pending: PendingFile | undefined

export const pendingFile = (): PendingFile | undefined => pending

export function openAfterPage(path: string): void {
  pending = { path }
}

export function dropPendingFile(): void {
  pending = undefined
}

export function openPendingFile(): void {
  const file = pending
  if (file === undefined) return
  pending = undefined
  globalThis.location.assign(file.path)
}
