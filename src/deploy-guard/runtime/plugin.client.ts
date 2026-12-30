import { addRouteMiddleware, defineNuxtPlugin, useRouter, useRuntimeConfig } from 'nuxt/app'

import layouts from '#build/layouts'
import { namedMiddleware } from '#build/middleware'

import { holds } from '../../version/state.ts'
import { CHUNK_RELOAD_BLOCKED_EVENT, PAGE_UNREACHABLE_EVENT } from '../events.ts'
import { createChunkGuard } from './chunk-guard.ts'
import { firstScreen } from './first-screen.client.ts'
import { loadState } from './load-state.ts'

/* Chunk failures after mounting; before it the inline script handles them (inline/dead-load.ts). The guard
   does not swallow the error: the import really fails, so on the next access Vue and the router load
   the chunk again instead of getting `undefined` in place of the module. */
export default defineNuxtPlugin((nuxtApp) => {
  const state = loadState()
  if (state === undefined) {
    return
  }
  const { app } = useRuntimeConfig()
  const router = useRouter()

  /* The last navigation started. A failed chunk of a navigation the person has already replaced with another
     would take them back. A navigation that failed before this middleware does not get into `started`:
     it is the last one. */
  const started = new WeakSet<object>()
  let latest: { fullPath: string } | undefined
  let isNavigating = false
  addRouteMiddleware((to) => {
    started.add(to)
    latest = to
    isNavigating = true
    /* A new navigation in a working application: the document has not gone anywhere, whatever `beforeunload` promised. */
    if (state.phase === 'mounted') {
      state.leaving = false
    }
  })
  router.afterEach((to) => {
    if (to === latest) isNavigating = false
  })

  /* The guard asks only when it is about to reload. */
  let wasHeld = false
  const guard = createChunkGuard({
    buildId: app.buildId,
    entryUrl: document.querySelector<HTMLScriptElement>(`script[type="module"][src*="${app.buildAssetsDir}"]`)?.src,
    retried: state.retried,
    isLeaving: () => state.leaving,
    isHeld() {
      const isHeld = holds.size > 0
      wasHeld ||= isHeld
      return isHeld
    },
    /* The verdict arrived in the middle of a navigation: then go to its page, so the click is not lost. */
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

  /* The code of pages, layouts and named middleware is loaded by a navigation, and outside a navigation only by link prefetch. There is
     nothing else to tell its failure from a lazy component's failure by: the error is the same, and Safari does not even name
     the file in it. */
  let pageLoads = 0
  /* Not immediately: while a file the page works without is loading, a failure is announced several microtasks later than
     the failure itself (src/sentry/runtime/utils/quiet-import.ts). */
  const loaded = (): void => {
    setTimeout(() => {
      pageLoads -= 1
    })
  }
  /* A proxy, not a wrapper: the page component itself can be a function too, and it must remain itself. */
  function watchLoads(holder: Record<string, unknown>, keys = Object.keys(holder), isPage = false): void {
    for (const key of keys) {
      const load = holder[key]
      if (typeof load !== 'function') continue
      holder[key] = new Proxy(load, {
        /* The proxy's own text is "native code", and project tests recognize the page file by the loader's text. */
        get(target, name): unknown {
          return name === 'toString' ? () => String(target) : Reflect.get(target, name)
        },
        apply(target, self, args): unknown {
          function run(): unknown {
            const result: unknown = Reflect.apply(target, self, args)
            if (result instanceof Promise) {
              pageLoads += 1
              result.then(loaded, loaded)
            }
            return result
          }
          /* Outside a navigation only prefetch requests page code. */
          const isPrefetch = isPage && state!.phase === 'mounted' && !isNavigating
          return (isPrefetch && firstScreen()?.then(run)) || run()
        },
      })
    }
  }
  for (const { components } of router.getRoutes()) watchLoads(components ?? {}, undefined, true)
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
  /* `onError` will report a new failure. */
  const openAgain = (path: string): void => void router.push(path).catch(() => {})
  /* While the guard is deciding, the navigation is still in progress: a verdict about the chunk itself,
     if it comes first, must open its page too. */
  async function stopNavigation(error: unknown, path: string): Promise<void> {
    const asked = latest
    const isWanted = (): boolean => latest === asked
    wasHeld = false
    if (state!.phase === 'mounted' && (await guard.navigationFailed(error, router.resolve(path).href, isWanted))) {
      const detail = { retry: () => openAgain(path), isHeld: wasHeld }
      window.dispatchEvent(new CustomEvent(PAGE_UNREACHABLE_EVENT, { detail }))
    }
    if (isWanted()) isNavigating = false
  }
  router.onError((error, to) => {
    if (to === latest || !started.has(to)) void stopNavigation(error, to.fullPath)
  })
})
