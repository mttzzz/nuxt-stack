import { addRouteMiddleware, defineNuxtPlugin, useRouter, useRuntimeConfig } from 'nuxt/app'

import layouts from '#build/layouts'
import { namedMiddleware } from '#build/middleware'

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

  /* Последний начатый переход. Упавший чанк перехода, который человек уже сменил другим, увёл бы его обратно. Переход, упавший раньше
     этого middleware, в `started` не попадает — он последний и есть. */
  const started = new WeakSet<object>()
  let latest: { fullPath: string } | undefined
  let isNavigating = false
  addRouteMiddleware((to) => {
    started.add(to)
    latest = to
    isNavigating = true
    /* Новый переход в работающем приложении: документ никуда не ушёл, что бы ни обещал `beforeunload`. */
    if (state.phase === 'mounted') {
      state.leaving = false
    }
  })
  router.afterEach((to) => {
    if (to === latest) isNavigating = false
  })

  const guard = createChunkGuard({
    buildId: app.buildId,
    entryUrl: document.querySelector<HTMLScriptElement>(`script[type="module"][src*="${app.buildAssetsDir}"]`)?.src,
    retried: state.retried,
    isLeaving: () => state.leaving,
    /* Вердикт пришёл посреди перехода — тогда на его страницу: щелчок не пропадёт. */
    reload(target = isNavigating && latest ? router.resolve(latest.fullPath).href : undefined) {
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

  /* Код страниц, макетов и именованных middleware грузит переход, а вне перехода — только предзагрузка по ссылке. Отличить её сбой от сбоя
     ленивого компонента больше не по чему: ошибка у них одна, а Safari не называет в ней и файла. */
  let pageLoads = 0
  /* Не сразу: пока грузится SDK Sentry, о сбое объявляют на несколько микрозадач позже самого сбоя (src/sentry/runtime/utils/quiet-import.ts). */
  const loaded = (): void => {
    setTimeout(() => {
      pageLoads -= 1
    })
  }
  /* Прокси, а не обёртка: функцией бывает и сам компонент страницы, и он обязан остаться собой. */
  function watchLoads(holder: Record<string, unknown>, keys = Object.keys(holder)): void {
    for (const key of keys) {
      const load = holder[key]
      if (typeof load !== 'function') continue
      holder[key] = new Proxy(load, {
        /* Текст самого прокси — «native code», а по тексту загрузчика тесты проектов узнают файл страницы. */
        get(target, name): unknown {
          return name === 'toString' ? () => String(target) : Reflect.get(target, name)
        },
        apply(target, self, args) {
          const result: unknown = Reflect.apply(target, self, args)
          if (result instanceof Promise) {
            pageLoads += 1
            result.then(loaded, loaded)
          }
          return result
        },
      })
    }
  }
  for (const { components } of router.getRoutes()) watchLoads(components ?? {})
  for (const layout of Object.values<Record<string, unknown>>(layouts)) watchLoads(layout, ['__asyncLoader'])
  watchLoads(namedMiddleware)

  nuxtApp.hook('app:mounted', () => {
    if (state.phase === 'loading') {
      state.phase = 'mounted'
    }
  })
  nuxtApp.hook('app:chunkError', ({ error }) => {
    if (state.phase === 'mounted') {
      void guard.chunkFailed(error, { isAwaited: pageLoads === 0 || isNavigating })
    }
  })
  router.onError((error, to) => {
    if (to === latest) isNavigating = false
    if (state.phase === 'mounted' && (to === latest || !started.has(to))) {
      guard.navigationFailed(error, router.resolve(to.fullPath).href)
    }
  })
})
