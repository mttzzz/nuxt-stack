/* A FILE AFTER SIGN-IN. An `/api/…` address is opened by the package's plugin once the next page is already shown: while the browser's own
   navigation has no response, WebKit aborts everything the tab is loading, including that page's chunk. No imports: the module goes into
   the entry of every application. */

/** A new object every time the sign-in page is left: the plugin uses it to tell whose navigation arrived. */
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
