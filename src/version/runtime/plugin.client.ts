import { defineNuxtPlugin, useRouter, useRuntimeConfig } from 'nuxt/app'
import { type ComponentPublicInstance, inject } from 'vue'

import { emitManifestUpdate, hasNotice, navigationReload } from '#nuxt-stack/version/config'

import { loadState } from '../../deploy-guard/runtime/load-state.ts'
import { describeFailure } from '../../errors/index.ts'
import { keeping } from '../../keep/keepers.ts'
import { isRead } from '../../request-kind.ts'
import { announce, countWrite, holds, state, writes } from '../state.ts'
import { BUILD_HEADER, createBuildWatch } from '../watch.ts'
import { holdPage } from './hold-page.ts'
import { retiring } from './retire.ts'

const POLL_INTERVAL_MS = 60_000
/* A reload hit an old pod: the next one is no sooner than this, else a navigation the app itself makes on opening would loop. */
const RELOAD_GAP_MS = 15_000
/* The next step of the same operation goes out immediately after the previous one's response. */
const SAVED_GAP_MS = 500
/* As long as the browser may be asking. */
const STAYED_MS = 5_000
const ACCEPTED_KEY = 'nuxt-stack:accepted-build'
const ERROR_KEY = 'nuxt-stack:error-reload-build'
const RELOADED_AT_KEY = 'nuxt-stack:reloaded-at'
/* Vue error codes after which the page itself is broken: setup, render, async component loader, update.
   Handlers, `watch` and hooks come after a user action, and a reload would erase what has been typed. */
const BROKEN_PAGE = /#runtime-(?:0|1|13|15)$/u

/* `<NuxtErrorBoundary>` itself showed the error as a block: the rest of the page is intact, and a reload would
   erase what has been typed next to it. It calls the same hook, so we look for it among the parents. The
   boundary does not catch its own render, so the boundary itself does not count. */
function isShownByBoundary(instance: ComponentPublicInstance | null): boolean {
  for (let parent = instance?.$.parent; parent; parent = parent.parent) {
    if (parent.type.name === 'NuxtErrorBoundary') return true
  }
  return false
}

/* In embedded browsers and private modes, merely accessing `sessionStorage` throws. */
function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): boolean {
  try {
    sessionStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

function reload(): void {
  /* So that a failed chunk does not start a second reload. */
  const guard = loadState()
  if (guard !== undefined) guard.leaving = true
  write(RELOADED_AT_KEY, String(Date.now()))
  /* A page that asks «leave?» need not ask about what comes back; whoever stays all the same is asked again by the browser's own reload. */
  keeping.isReloading = true
  setTimeout(() => (keeping.isReloading = false), STAYED_MS)
  location.reload()
}

function accept(build: string): void {
  write(ACCEPTED_KEY, build)
  reload()
}

/* `keepalive` gets through even after the page is gone; Sentry marks are sent the same way. */
function isWrite(input: RequestInfo | URL, init: RequestInit | undefined): boolean {
  const isDetached = init?.keepalive ?? (input instanceof Request && input.keepalive)
  return !isDetached && !isRead(input, init)
}

/** The running mutations of vue-query, if the project has it. */
let mutations: (() => number) | undefined

/* A project that shows a notice of its own has words of its own for what it waits for, and names it all in `isSaving`. */
const isSaving = (): boolean =>
  writes.inFlight > 0 ||
  state.options?.isSaving?.() === true ||
  (state.options?.notify === undefined && (mutations?.() ?? 0) > 0)

/* Whether this navigation can be done as a full load. */
function mayLeave(): boolean {
  const { canReload, isSaving: hasOwn } = state.options ?? {}
  if (!navigationReload && canReload === undefined && hasOwn === undefined) return false
  if (isSaving() || holds.size > 0 || canReload?.('navigation') === false) return false
  return Date.now() - Number(read(RELOADED_AT_KEY)) >= RELOAD_GAP_MS
}

export default defineNuxtPlugin((nuxtApp) => {
  const { app } = useRuntimeConfig()
  const router = useRouter()
  const request = globalThis.fetch
  /* The name it has in vue-query itself, which is not imported: a project may not have it. Its plugin may run after this one. */
  const queries = () =>
    nuxtApp.vueApp.runWithContext(() => inject<{ isMutating: () => number } | undefined>('VUE_QUERY_CLIENT', undefined))
  mutations = () => queries()?.isMutating() ?? 0

  const assets = app.buildAssetsDir.replace(/^\/|\/$/gu, '')
  const watch = createBuildWatch({
    buildId: app.buildId,
    latestUrl: `${(app.cdnURL || app.baseURL).replace(/\/$/u, '')}/${assets}/builds/latest.json`,
    pageUrl: () => location.pathname + location.search,
    request,
    onNewBuild(build) {
      /* The user has already clicked «Обновить» and got the old pod: we do not prompt a second time. */
      if (read(ACCEPTED_KEY) === build) return
      offer(build)
      if (emitManifestUpdate) void nuxtApp.callHook('app:manifest:update', { id: build, timestamp: Date.now() })
    },
  })
  state.status = watch.status

  let waiting: ReturnType<typeof setInterval> | undefined
  function acceptWhenSaved(build: string): void {
    const { failed } = writes
    waiting ??= setInterval(() => {
      if (isSaving() || Date.now() - writes.endedAt < SAVED_GAP_MS) return
      clearInterval(waiting)
      waiting = undefined
      /* The write failed: the typed input and the failure message are still on screen, the user decides again. So too with something
         unsent in the tab. */
      if (writes.failed === failed && holds.size === 0) accept(build)
      else offer(build)
    }, SAVED_GAP_MS)
  }
  function offer(build: string): void {
    state.pending = () => {
      const isLater = isSaving()
      if (isLater) acceptWhenSaved(build)
      else accept(build)
      return !isLater
    }
    announce()
  }

  const forgotten = retiring({ watch, isSaving, request, reload })

  function tick(): void {
    const build = watch.newBuild()
    /* The person has already been told: there is nothing more to ask. */
    if (document.visibilityState === 'visible' && (build === undefined || build === read(ACCEPTED_KEY))) {
      void watch.poll()
    }
  }
  setInterval(() => {
    tick()
    void forgotten.tick()
  }, POLL_INTERVAL_MS)
  document.addEventListener('visibilitychange', tick)

  const api = `${location.origin}${app.baseURL}api/`
  async function seeing(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const send = () => request(input, init)
    const response = await (isWrite(input, init) ? countWrite(send, ({ ok }) => ok) : send())
    const build = response.headers.get(BUILD_HEADER)
    if (build !== null && response.url.startsWith(api)) void watch.suspect(build)
    return response
  }
  /* `$fetch` reads `globalThis.fetch` on every call. A client that saved `fetch` at creation will not get here: it is left with polling. */
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Bun types add a field to `fetch` that the browser does not have */
  globalThis.fetch = seeing as typeof fetch

  async function reloadAfterError(mayReload: boolean): Promise<void> {
    await (mayReload ? watch.recheck() : watch.poll())
    const build = watch.newBuild()
    if (!mayReload || build === undefined || loadState()?.leaving === true) return
    if (isSaving() || holds.size > 0 || state.options?.canReload?.('error') === false || read(ERROR_KEY) === build)
      return
    /* Without storage, "once per build" cannot be enforced: `notify` remains. */
    if (write(ERROR_KEY, build)) reload()
  }

  nuxtApp.hook('vue:error', (error, instance, info) => {
    if (state.options === undefined && !hasNotice) return
    /* A new build does not fix a failed request: we reload only because of a code error. */
    const isBroken = BROKEN_PAGE.test(info) && !isShownByBoundary(instance) && describeFailure(error).kind === 'bug'
    void reloadAfterError(isBroken)
  })

  router.afterEach((to, from, failure) => {
    /* Only to a different page: search, filters and panels are kept in the query. */
    if (failure !== undefined && failure !== null) return
    if (to.path === from.path) return
    forgotten.moved()
    if (watch.newBuild() === undefined || !mayLeave()) return
    holdPage(to, from, reload)
  })
})
