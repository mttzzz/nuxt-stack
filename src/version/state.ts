/* Общее для `useNewVersion` из кода проекта и клиентского плагина пакета: кто из них запустится раньше, не задано. */
import type { BuildStatus } from './watch.ts'

export type ReloadReason = 'navigation' | 'error'

export interface NewVersionOptions {
  /** Поды уже отдают новую сборку: проект показывает тост или окно. `reload` — по нажатию человека; `false` — страница осталась, потому что
   *  идёт запись: скажите об этом. */
  notify: (update: { reload: () => boolean }) => void
  /** Идёт запись, и перезагрузка оборвала бы её. Спрашивают каждый раз заново: по кнопке, перед переходом и после ошибки. */
  isSaving?: (() => boolean) | undefined
  /** `false` — без спроса человека сейчас нельзя, например есть несохранённое. По кнопке не спрашивают. */
  canReload?: ((reason: ReloadReason) => boolean) | undefined
}

export const state: {
  options?: NewVersionOptions | undefined
  /** `reload` сборки, о которой проекту ещё не сказали. */
  pending?: (() => boolean) | undefined
  /** Ставит плагин; без него — сервер и dev — сверять нечем. */
  status?: () => Promise<BuildStatus>
} = {}

export function announce(): void {
  const { options, pending } = state
  if (options === undefined || pending === undefined) return
  state.pending = undefined
  options.notify({ reload: pending })
}
