/* ЧТЕНИЯ МИМО VUE-QUERY (селекты, строки таблиц, своё хранилище проекта): о сбое, про который страница молчит, скажет та же полоска
   `/query/notice`. */

import { getCurrentScope, onScopeDispose, shallowReactive } from 'vue'

export interface DirectRead {
  /** Ошибка чтения, пока оно на экране. Держите её до ответа, а не до новой попытки: иначе полоска мигает. */
  error: () => unknown
  hasData: () => boolean
  /** Данные на экране есть, но прежние: когда пришли. `undefined` — их нет или не хватает части. */
  staleSince?: () => number | undefined
  /** The read that is under way: since when an answer has been awaited, its own retries included, and what the last attempt failed with. With it the
   *  strip does not wait for the read to give up. */
  asking?: () => Asking | undefined
  /** Прочитать заново: по «Повторить» и само, раз в полминуты и реже. `isAsked` — a person asks or the network is back: cut the attempt that hangs. */
  retry: (isAsked: boolean) => Promise<void>
}

export interface Asking {
  since: number
  error?: unknown
}

export const directReads: Set<DirectRead> = shallowReactive(new Set())

/** Отдаёт чтение полоске. До конца области: ушёл компонент — ушёл и его сбой. */
export function watchDirectRead(read: DirectRead): void {
  if (import.meta.server || getCurrentScope() === undefined) return
  directReads.add(read)
  onScopeDispose(() => directReads.delete(read))
}
