import { getCurrentScope, onScopeDispose } from 'vue'

import { announce, type NewVersionOptions, state } from './state.ts'
import type { BuildStatus } from './watch.ts'

export type { NewVersionOptions, ReloadReason } from './state.ts'
export type { BuildStatus } from './watch.ts'

/**
 * Что делать с новой сборкой. Опрос и полная загрузка на следующем переходе работают и без этого вызова; он добавляет показ,
 * `canReload` и перезагрузку после ошибки отрисовки. Вызов один на приложение, в `app.vue`; на сервере и в dev молчит.
 */
export function useNewVersion(options: NewVersionOptions): void {
  /* `app.vue` рисует и сервер, а состояние модуля там общее на все запросы. */
  if (typeof window === 'undefined') return
  state.options = options
  if (getCurrentScope() !== undefined) {
    onScopeDispose(() => {
      if (state.options === options) state.options = undefined
    })
  }
  announce()
}

/**
 * Свежая сверка сборки. `outdated` — вышла другая: то, что прислал новый сервер, старому коду применять не стоит. CDN молчит 5 с —
 * `current`, и тогда же, когда `latest.json` называет другую, а все поды отвечают сборкой вкладки: выкатку откатили.
 */
export function whenBuildChecked(): Promise<BuildStatus> {
  return state.status?.() ?? Promise.resolve('current')
}
