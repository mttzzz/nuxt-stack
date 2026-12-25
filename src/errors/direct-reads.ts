/* ЧТЕНИЯ МИМО VUE-QUERY (селекты и строки таблиц): о сбое, про который страница молчит, скажет та же полоска `/query/notice`. */

import { getCurrentScope, onScopeDispose, shallowReactive } from 'vue'

export interface DirectRead {
  /** Ошибка, пока чтение на экране; нет — ответ пришёл или ещё едет. */
  error: () => unknown
  hasData: () => boolean
  /** Данные на экране есть, но прежние: когда пришли. Нет — их нет вовсе. */
  staleSince?: () => number
  retry: () => Promise<void>
}

export const directReads: Set<DirectRead> = shallowReactive(new Set())

/** До конца области: ушёл компонент — ушёл и его сбой. */
export function watchDirectRead(read: DirectRead): void {
  if (import.meta.server || getCurrentScope() === undefined) return
  directReads.add(read)
  onScopeDispose(() => directReads.delete(read))
}
