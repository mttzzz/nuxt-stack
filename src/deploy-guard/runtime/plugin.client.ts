import { addRouteMiddleware, defineNuxtPlugin, reloadNuxtApp, useRouter, useRuntimeConfig } from 'nuxt/app'

import { CHUNK_RELOAD_BLOCKED_EVENT } from '../events.ts'
import { createChunkGuard } from './chunk-guard.ts'
import { loadState } from './load-state.ts'

/* Сбои чанков после монтирования; до него их ведёт inline-скрипт (inline/dead-load.ts). Ошибку guard не гасит: импорт падает
   по-настоящему, поэтому Vue и роутер при следующем обращении загрузят чанк заново, а не получат `undefined` вместо модуля. */
export default defineNuxtPlugin((nuxtApp) => {
  const state = loadState()
  if (state === undefined) {
    return
  }
  const { app } = useRuntimeConfig()
  const router = useRouter()

  const guard = createChunkGuard({
    buildId: app.buildId,
    entryUrl: document.querySelector<HTMLScriptElement>(`script[type="module"][src*="${app.buildAssetsDir}"]`)?.src,
    retried: state.retried,
    isLeaving: () => state.leaving,
    reload(target) {
      state.leaving = true
      if (target === undefined) {
        location.replace(state.retryUrl(location.href, 'chunk'))
      } else {
        location.assign(state.retryUrl(target, 'chunk'))
      }
    },
    report(detail) {
      window.dispatchEvent(new CustomEvent(CHUNK_RELOAD_BLOCKED_EVENT, { detail }))
    },
  })

  /* Последний начатый переход. Упавший чанк перехода, который человек уже сменил другим, увёл бы его обратно. Переход, упавший раньше
     этого middleware, в `started` не попадает — он последний и есть. */
  const started = new WeakSet<object>()
  let latest: object | undefined
  addRouteMiddleware((to) => {
    started.add(to)
    latest = to
    /* Новый переход в работающем приложении: документ никуда не ушёл, что бы ни обещал `beforeunload`. */
    if (state.phase === 'mounted') {
      state.leaving = false
    }
  })

  nuxtApp.hook('app:mounted', () => {
    if (state.phase === 'loading') {
      state.phase = 'mounted'
    }
  })
  nuxtApp.hook('app:chunkError', ({ error }) => {
    if (state.phase === 'mounted') {
      void guard.chunkFailed(error)
    }
  })
  router.onError((error, to) => {
    if (state.phase === 'mounted' && (to === latest || !started.has(to))) {
      guard.navigationFailed(error, router.resolve(to.fullPath).href)
    }
  })

  /* Опрос Nuxt увидел новую сборку: следующий переход — полной загрузкой. Это делал его плагин chunk-reload, выключенный в setup.ts. Только на
     другую страницу: поиск, фильтры и панели живут в query, и перезагрузка пришлась бы на середину набора. */
  nuxtApp.hooks.hookOnce('app:manifest:update', () => {
    router.beforeResolve((to, from) => {
      if (!state.leaving && to.path !== from.path) {
        reloadNuxtApp({ path: router.resolve(to.fullPath).href })
      }
    })
  })
})
