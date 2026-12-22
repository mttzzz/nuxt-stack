import { afterAll, afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'

import { effectScope, type EffectScope, nextTick, ref, watch } from 'vue'

import { type SelectSearchOptions, useSelectSearch } from '../../src/tables/index.ts'
import { gate, openTablesServer, settle, until } from './server.ts'

/* Поиск в селекте против настоящей ручки: 149 своих людей и один чужой. */

const server = await openTablesServer(91)
afterAll(() => server.stop())

const scopes: EffectScope[] = []
beforeEach(() => server.reset())
afterEach(() => {
  jest.useRealTimers()
  for (const scope of scopes.splice(0)) scope.stop()
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
})

function run<T>(build: () => T): { search: T; scope: EffectScope } {
  const scope = effectScope()
  scopes.push(scope)
  return { search: scope.run(build)!, scope }
}

const open = (options: Partial<SelectSearchOptions<number>> = {}) =>
  run(() => useSelectSearch<number>({ endpoint: '/api/people', initialLimit: 20, ...options, multiple: false }))

const many = (options: Partial<SelectSearchOptions<number>> = {}) =>
  run(() => useSelectSearch<number>({ endpoint: '/api/people', initialLimit: 20, ...options, multiple: true }))

const searches = () => server.hits.map((url) => url.searchParams.get('search'))
const offline = () => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
  server.intercept = () => Response.json({ message: 'нет' }, { status: 503 })
}

describe('выдача', () => {
  test('до loadInitial молчит; после — выдача уже в items, второй вызов без запроса', async () => {
    const { search } = open()
    await settle()
    expect(server.hits.length).toBe(0)

    await search.loadInitial()
    expect(search.items.value).toHaveLength(20)
    expect(search.items.value[0]).toEqual({ value: 1, label: 'человек 001' })
    expect(search.isInitialized.value).toBe(true)
    await search.loadInitial()
    expect(server.hits.length).toBe(1)
    expect(server.hits[0]?.searchParams.get('limit')).toBe('20')
  })

  test('пауза набора стоит перед запросом: три буквы — один поиск', async () => {
    const { search } = open({ searchDebounce: 300 })
    await search.loadInitial()
    jest.useFakeTimers()
    for (const text of ['1', '12', '120']) {
      search.searchTerm.value = text
      // oxlint-disable-next-line no-await-in-loop -- буквы набираются по очереди
      await nextTick()
      jest.advanceTimersByTime(200)
    }
    await settle()
    expect(server.hits.length).toBe(1)
    jest.advanceTimersByTime(100)
    await until(() => search.items.value.length === 1)
    expect(searches()).toEqual([null, '120'])
    expect(search.items.value[0]?.value).toBe(120)
  })

  test('стёртый до ответа поиск список не очищает: прежняя выдача на экране всё время', async () => {
    const { search } = open({ searchDebounce: 0 })
    await search.loadInitial()
    const sizes: number[] = []
    watch(search.items, (items) => sizes.push(items.length), { flush: 'sync' })
    const failures: unknown[] = []
    watch(search.failure, (failure) => failures.push(failure), { flush: 'sync' })
    const slow = gate()
    server.intercept = (url) => (url.searchParams.has('search') ? slow.hold() : undefined)

    search.searchTerm.value = '12'
    await until(() => server.hits.length === 2)
    expect(search.isSearching.value).toBe(true)
    expect(search.items.value).toHaveLength(20)

    search.searchTerm.value = ''
    await until(() => server.hits.length === 3)
    expect(search.items.value).toHaveLength(20)
    slow.release()
    await until(() => !search.isSearching.value)
    await settle()
    expect(search.items.value).toHaveLength(20)
    expect(sizes.filter((size) => size !== 20)).toEqual([])
    expect(failures, 'отмена — не сбой').toEqual([])
  })

  test('поздний ответ прежнего поиска не перетирает новый', async () => {
    const { search } = open({ searchDebounce: 0 })
    await search.loadInitial()
    const slow = gate()
    server.intercept = (url) => (url.searchParams.get('search') === '10' ? slow.hold() : undefined)
    search.searchTerm.value = '10'
    await until(() => server.hits.length === 2)
    search.searchTerm.value = '120'
    await until(() => search.items.value.length === 1)
    slow.release()
    await settle()
    expect(search.items.value.map((item) => item.value)).toEqual([120])
  })

  test('прежний поиск отменяется сигналом и у своего транспорта', async () => {
    const signals: AbortSignal[] = []
    const { search } = open({
      searchDebounce: 0,
      request: (_url, { signal }) => {
        signals.push(signal)
        return new Promise(() => {})
      },
    })
    void search.loadInitial()
    search.searchTerm.value = '1'
    await until(() => signals.length === 2)
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false])
  })

  test('параметры зависимого селекта сменились — выдача читается заново', async () => {
    const owner = ref('a')
    const { search } = open({ queryParams: () => ({ owner: owner.value }) })
    await search.loadInitial()
    owner.value = 'b'
    await until(() => server.hits.length === 2)
    expect(server.hits.map((url) => url.searchParams.get('owner'))).toEqual(['a', 'b'])
  })

  test('открытие окна — сброс выбора и поиска и ровно один свежий запрос', async () => {
    const openRef = ref(false)
    const { search } = open({ openRef, searchDebounce: 0 })
    openRef.value = true
    await until(() => search.items.value.length === 20)
    search.searchTerm.value = '120'
    await until(() => search.items.value.length === 1)
    search.setSelected(search.items.value[0])
    openRef.value = false
    await nextTick()
    openRef.value = true
    await until(() => search.items.value.length === 20 && !search.isLoading.value)
    await settle()
    expect(search.selected.value).toBeUndefined()
    expect(search.searchTerm.value).toBe('')
    expect(searches()).toEqual([null, '120', null])
  })
})

describe('loadInitial ждёт состояния выдачи, а не обещания запроса', () => {
  test('без сети — кончается сбоем, а не висит', async () => {
    offline()
    const { search } = open()
    await search.loadInitial()
    expect(search.failure.value?.kind).toBe('unavailable')
    expect(search.items.value).toEqual([])
    expect(search.isLoading.value).toBe(false)
  })

  test('окно закрыли, пока выдача в пути, — кончается', async () => {
    server.intercept = () => new Promise<Response>(() => {})
    const { search, scope } = open()
    const loading = search.loadInitial()
    await until(() => server.hits.length === 1)
    scope.stop()
    await loading
    expect(search.items.value).toEqual([])
  })

  test('сброс посреди загрузки — кончается', async () => {
    server.intercept = () => new Promise<Response>(() => {})
    const { search } = open()
    const loading = search.loadInitial()
    search.reset()
    await loading
    expect(search.isInitialized.value).toBe(false)
  })

  test('молчащий сервер — кончается по сроку', async () => {
    jest.useFakeTimers()
    server.intercept = () => new Promise<Response>(() => {})
    const { search } = open()
    const loading = search.loadInitial()
    await until(() => server.hits.length === 1)
    jest.advanceTimersByTime(20_000)
    await loading
    expect(search.failure.value?.kind).toBe('timeout')
  })

  test('параметры сменились посреди первой загрузки — ждёт последнюю выдачу', async () => {
    const first = gate()
    server.intercept = (url) => (url.searchParams.get('owner') === 'a' ? first.hold() : undefined)
    const owner = ref('a')
    const { search } = open({ queryParams: () => ({ owner: owner.value }) })
    const loading = search.loadInitial()
    await until(() => server.hits.length === 1)
    owner.value = 'b'
    await loading
    expect(server.hits.map((url) => url.searchParams.get('owner'))).toEqual(['a', 'b'])
    expect(search.items.value).toHaveLength(20)
  })

  test('тёплый кеш: выдача по этим параметрам уже есть — не ждёт перечитывания', async () => {
    const owner = ref('a')
    const { search } = open({ queryParams: () => ({ owner: owner.value }) })
    await search.loadInitial()
    owner.value = 'b'
    await until(() => server.hits.length === 2)
    const slow = gate()
    server.intercept = () => slow.hold()
    owner.value = 'a'
    await nextTick()
    await search.loadInitial()
    expect(search.items.value).toHaveLength(20)
    slow.release()
  })
})

describe('выбранное и форма', () => {
  test('значение дальше первой выдачи дочитывается по selectedIds, модель формы цела', async () => {
    const modelValue = ref<number | number[] | undefined>(120)
    const { search } = open({ modelValue, immediate: true })
    await until(() => search.selected.value !== undefined)
    expect(search.selected.value).toEqual({ value: 120, label: 'человек 120' })
    expect(search.items.value[0]?.value).toBe(120)
    expect(modelValue.value).toBe(120)
    expect(server.hits.at(-1)?.searchParams.get('selectedIds')).toBe('120')
  })

  test('чужой записи нет в ответе, а без сети она не читается — значение всё равно не теряется', async () => {
    const modelValue = ref<number | number[] | undefined>()
    const { search } = many({ modelValue })
    await search.loadInitial()
    await search.setSelectedByValue([2, 150])
    expect(search.selected.value).toEqual([
      { value: 2, label: 'человек 002' },
      { value: 150, label: 'Нет в списке' },
    ])
    expect(modelValue.value).toEqual([2, 150])

    offline()
    await search.setSelectedByValue([130])
    expect(search.selected.value).toEqual([{ value: 130, label: 'Не загружено' }])
    expect(modelValue.value).toEqual([130])
  })

  test('поздний ответ `selectedIds` не перетирает то, что выбрали или сбросили после', async () => {
    const modelValue = ref<number | number[] | undefined>()
    const { search } = open({ modelValue })
    await search.loadInitial()
    const slow = gate()
    server.intercept = (url) => (url.searchParams.has('selectedIds') ? slow.hold() : undefined)

    const late = search.setSelectedByValue(120)
    search.selected.value = { value: 7, label: 'человек 007' }
    slow.release()
    await late
    expect(modelValue.value).toBe(7)

    /* Окно закрыли и открыли, ничего не выбрав: значение до и после сброса — одно и то же `undefined`. */
    search.reset()
    const again = gate()
    server.intercept = () => again.hold()
    const stale = search.setSelectedByValue(130)
    search.reset()
    again.release()
    await stale
    expect(search.selected.value).toBeUndefined()
  })

  test('выбор заполняет модель; выбранное в выдаче при пустом поиске, при поиске — нет', async () => {
    const modelValue = ref<number | number[] | undefined>()
    const { search } = many({ modelValue, searchDebounce: 0 })
    await search.loadInitial()
    search.setSelected([{ value: 99, label: 'человек 099' }])
    expect(modelValue.value).toEqual([99])
    expect(search.value()).toEqual([99])
    expect(search.items.value[0]?.value).toBe(99)

    search.searchTerm.value = '001'
    await until(() => search.items.value.length === 1)
    expect(search.items.value[0]?.value).toBe(1)

    await search.setSelectedByValue([])
    expect(modelValue.value).toEqual([])
  })
})
