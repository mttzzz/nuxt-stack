/** Состояние документа, общее для inline-скриптов и клиентского плагина: `window.__sdg`. Создаёт его скрипт из <head> (inline/dead-load.ts). */
export interface LoadState {
  /**
   * `loading` → `mounted`: дальше сбои ведёт плагин. `retrying` (страница уходит на автоповтор) и `failed` (показан экран) —
   * конец документа: он ещё живёт, но всё, что в нём падает, — уже следствие, и guard молчит.
   */
  phase: 'loading' | 'mounted' | 'retrying' | 'failed'
  /**
   * Началась полная навигация. Firefox и Safari в этот миг обрывают загрузки старого документа, и импорты падают как при сбое
   * сети; перезагрузка в ответ отменила бы переход человека. Снимается через 10 с: `beforeunload` приходит и от ссылки на файл, а
   * документ остаётся.
   */
  leaving: boolean
  /** Сколько `waitForSession` ждут ответа прямо сейчас. Счёт, а не флаг: ждать могут и двое, и первый ответ второму ещё не ответ. */
  waiting: number
  /** Документ открыт автоповтором: второй подряд не поможет. */
  retried: boolean
  /** Адрес, с которым документ открыли (с маркером повтора, если он был). */
  openedUrl: string
  /** Что не загрузилось до монтирования. */
  failedKind?: 'chunk' | 'entry'
  /** Тот же адрес с маркером `sdg-retry=<kind>`. */
  retryUrl: (url: string, kind: string) => string
}

/** Нет в dev, на сервере и с `stack.deployGuard: false`. */
export function loadState(): LoadState | undefined {
  const { __sdg: state } = globalThis as typeof globalThis & { __sdg?: LoadState }
  return state
}
