/* ЧТЕНИЯ МИМО VUE-QUERY (селекты, строки таблиц, своё хранилище проекта): о сбое, про который страница молчит, скажет та же полоска
   `/query/notice`. */

import { getCurrentScope, onScopeDispose, shallowReactive } from 'vue'

export interface DirectRead {
  /** Ошибка чтения, пока оно на экране. Держите её до ответа, а не до новой попытки: иначе полоска мигает. */
  error: () => unknown
  hasData: () => boolean
  /** Данные на экране есть, но прежние: когда пришли. `undefined` — их нет или не хватает части. */
  staleSince?: () => number | undefined
  /** Прочитать заново: по «Повторить» и само, раз в полминуты и реже. */
  retry: () => Promise<void>
}

export const directReads: Set<DirectRead> = shallowReactive(new Set())

/** Отдаёт чтение полоске. До конца области: ушёл компонент — ушёл и его сбой. */
export function watchDirectRead(read: DirectRead): void {
  if (import.meta.server || getCurrentScope() === undefined) return
  directReads.add(read)
  onScopeDispose(() => directReads.delete(read))
}
