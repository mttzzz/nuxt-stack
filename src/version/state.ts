/* Общее для `useNewVersion` из кода проекта и клиентского плагина пакета: кто из них запустится раньше, не задано. */
import type { BuildStatus } from './watch.ts'

export type ReloadReason = 'navigation' | 'error'

export interface NewVersionOptions {
  /**
   * Поды уже отдают новую сборку: проект показывает тост или окно. `reload` — по нажатию человека. Идёт запись — отвечает `false`, и страница
   * обновится сама, когда та кончится; не удалась — `notify` зовётся снова.
   */
  notify: (update: { reload: () => boolean }) => void
  /**
   * Идёт запись, которой пакет не видит, и перезагрузка оборвала бы её: свой `XMLHttpRequest`, пауза между шагами операции. Записи через
   * `$fetch` и `fetch` и загрузки `/uploads/client` он считает сам.
   */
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

/** Записи вкладки: сколько в пути, когда кончилась последняя и сколько не удалось. */
export const writes = { inFlight: 0, endedAt: 0, failed: 0 }

/** Пока запись идёт, вкладка не перезагружается, а после неудачной — сама не станет: набранное ещё на экране. */
export async function countWrite<T>(write: () => Promise<T>, isSaved: (result: T) => boolean = () => true): Promise<T> {
  let saved = false
  writes.inFlight += 1
  try {
    const result = await write()
    saved = isSaved(result)
    return result
  } finally {
    writes.inFlight -= 1
    writes.endedAt = Date.now()
    if (!saved) writes.failed += 1
  }
}

export function announce(): void {
  const { options, pending } = state
  if (options === undefined || pending === undefined) return
  state.pending = undefined
  options.notify({ reload: pending })
}
