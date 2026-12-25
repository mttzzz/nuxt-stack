import { defineNuxtPlugin, useRouter, useRuntimeConfig } from 'nuxt/app'
import type { ComponentPublicInstance } from 'vue'

import { emitManifestUpdate, navigationReload } from '#nuxt-stack/version/config'

import { loadState } from '../../deploy-guard/runtime/load-state.ts'
import { describeFailure } from '../../errors/index.ts'
import { announce, state } from '../state.ts'
import { BUILD_HEADER, createBuildWatch } from '../watch.ts'
import { holdPage } from './hold-page.ts'

const POLL_INTERVAL_MS = 60_000
/* Перезагрузка попала на старый под — следующая не раньше: иначе переход, сделанный самим приложением при открытии, пошёл бы по кругу. */
const RELOAD_GAP_MS = 15_000
/* Следующий шаг той же операции уходит сразу за ответом прошлого. */
const SAVED_GAP_MS = 500
const ACCEPTED_KEY = 'nuxt-stack:accepted-build'
const ERROR_KEY = 'nuxt-stack:error-reload-build'
const RELOADED_AT_KEY = 'nuxt-stack:reloaded-at'
/* Коды ошибок Vue, после которых страница сломана сама: setup, отрисовка, загрузчик асинхронного компонента, обновление. Обработчики,
   watch и хуки приходят после действия человека, и набранное перезагрузка бы стёрла. */
const BROKEN_PAGE = /#runtime-(?:0|1|13|15)$/u

/* Ошибку показал блоком сам `<NuxtErrorBoundary>`: остальная страница цела, и набранное рядом с ним перезагрузка бы стёрла. Хук он зовёт
   такой же, поэтому узнаём его среди родителей. Свою отрисовку граница не ловит — её саму не считаем. */
function isShownByBoundary(instance: ComponentPublicInstance | null): boolean {
  for (let parent = instance?.$.parent; parent; parent = parent.parent) {
    if (parent.type.name === 'NuxtErrorBoundary') return true
  }
  return false
}

/* Во встроенных браузерах и приватных режимах бросает само обращение к `sessionStorage`. */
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
  /* Чтобы упавший чанк не начал вторую перезагрузку. */
  const guard = loadState()
  if (guard !== undefined) guard.leaving = true
  write(RELOADED_AT_KEY, String(Date.now()))
  location.reload()
}

function accept(build: string): void {
  write(ACCEPTED_KEY, build)
  reload()
}

/* Записи вкладки: сколько в пути, когда кончилась последняя и сколько не удалось. */
const writes = { inFlight: 0, endedAt: 0, failed: 0 }

/* `keepalive` доходит и после ухода страницы; отметки Sentry идут так же. */
function isWrite(input: RequestInfo | URL, init: RequestInit | undefined): boolean {
  const given = input instanceof Request ? input : undefined
  if (init?.keepalive ?? given?.keepalive) return false
  return !['GET', 'HEAD'].includes((init?.method ?? given?.method ?? 'GET').toUpperCase())
}

const isSaving = (): boolean => writes.inFlight > 0 || state.options?.isSaving?.() === true

/* Можно ли этот переход сделать полной загрузкой. */
function mayLeave(): boolean {
  const { canReload, isSaving: hasOwn } = state.options ?? {}
  if (!navigationReload && canReload === undefined && hasOwn === undefined) return false
  if (isSaving() || canReload?.('navigation') === false) return false
  return Date.now() - Number(read(RELOADED_AT_KEY)) >= RELOAD_GAP_MS
}

export default defineNuxtPlugin((nuxtApp) => {
  const { app } = useRuntimeConfig()
  const router = useRouter()
  const request = globalThis.fetch

  const assets = app.buildAssetsDir.replace(/^\/|\/$/gu, '')
  const watch = createBuildWatch({
    buildId: app.buildId,
    latestUrl: `${(app.cdnURL || app.baseURL).replace(/\/$/u, '')}/${assets}/builds/latest.json`,
    pageUrl: () => location.pathname + location.search,
    request,
    onNewBuild(build) {
      /* Человек уже нажал «Обновить» и получил старый под: второй раз не зовём. */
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
      /* Запись не удалась: набранное и слова об отказе ещё на экране, решает снова человек. */
      if (writes.failed === failed) accept(build)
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

  function tick(): void {
    const build = watch.newBuild()
    /* Проекту уже сказали — спрашивать больше нечего. */
    if (document.visibilityState === 'visible' && (build === undefined || build === read(ACCEPTED_KEY))) {
      void watch.poll()
    }
  }
  setInterval(tick, POLL_INTERVAL_MS)
  document.addEventListener('visibilitychange', tick)

  const api = `${location.origin}${app.baseURL}api/`
  async function seeing(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const isCounted = isWrite(input, init)
    let isSaved = false
    if (isCounted) writes.inFlight += 1
    try {
      const response = await request(input, init)
      isSaved = response.ok
      const build = response.headers.get(BUILD_HEADER)
      if (build !== null && response.url.startsWith(api)) void watch.suspect(build)
      return response
    } finally {
      if (isCounted) {
        writes.inFlight -= 1
        writes.endedAt = Date.now()
        if (!isSaved) writes.failed += 1
      }
    }
  }
  /* `$fetch` берёт `globalThis.fetch` на каждом вызове. Клиент, запомнивший `fetch` при создании, сюда не попадёт: ему остаётся опрос. */
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- типы Bun добавляют `fetch` поле, которого у браузера нет */
  globalThis.fetch = seeing as typeof fetch

  async function reloadAfterError(mayReload: boolean): Promise<void> {
    await (mayReload ? watch.recheck() : watch.poll())
    const build = watch.newBuild()
    if (!mayReload || build === undefined || loadState()?.leaving === true) return
    if (isSaving() || state.options?.canReload?.('error') === false || read(ERROR_KEY) === build) return
    /* Без хранилища «один раз на сборку» не удержать: остаётся `notify`. */
    if (write(ERROR_KEY, build)) reload()
  }

  nuxtApp.hook('vue:error', (error, instance, info) => {
    if (state.options === undefined) return
    /* Отказ запроса новая сборка не чинит: перезагружаем только из-за ошибки кода. */
    const isBroken = BROKEN_PAGE.test(info) && !isShownByBoundary(instance) && describeFailure(error).kind === 'bug'
    void reloadAfterError(isBroken)
  })

  router.afterEach((to, from, failure) => {
    /* Только на другую страницу: поиск, фильтры и панели живут в query. */
    if (failure !== undefined && failure !== null) return
    if (to.path === from.path || watch.newBuild() === undefined || !mayLeave()) return
    holdPage(to, from, reload)
  })
})
