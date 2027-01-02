import { afterAll, afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'

import { computed, effectScope, type EffectScope, nextTick, ref, watch } from 'vue'

import { directReads } from '../../src/errors/direct-reads.ts'
import {
  clearListCache,
  type SelectSearchOptions,
  type SingleSelectSearch,
  useSelectSearch,
} from '../../src/tables/index.ts'
import { gate, openTablesServer, settle, until } from './server.ts'

/* Search in a select against a real endpoint: 149 own people and one belonging to someone else. */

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

/** What the list says about a failure instead of options. */
const FAILED = ['Не удалось загрузить список', 'Повторить']
const labels = ({ items }: Pick<SingleSelectSearch<number>, 'items'>) => items.value.map(({ label }) => label)
/** The selected value is there immediately, and its name arrives later. */
const named = ({ selected }: Pick<SingleSelectSearch<number>, 'selected'>) =>
  until(() => selected.value !== undefined && selected.value.label !== 'Загрузка…')

const searches = () => server.hits.map((url) => url.searchParams.get('search'))
const askedIds = () => server.hits.flatMap((url) => url.searchParams.get('selectedIds') ?? [])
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

  test('пока ответа на набранное нет, строки прежней выдачи не выбрать; с ответом и без поиска — выбираются', async () => {
    const { search } = open({ searchDebounce: 0 })
    const canSelect = () => {
      const event = new Event('select', { cancelable: true })
      search.items.value[0]!.onSelect?.(event)
      return !event.defaultPrevented
    }
    await search.loadInitial()
    expect(canSelect()).toBe(true)

    const slow = gate()
    server.intercept = () => slow.hold()
    search.searchTerm.value = '120'
    /* A pause in typing would also be long enough to press Enter. */
    expect(canSelect()).toBe(false)
    await until(() => server.hits.length === 2)
    expect(canSelect()).toBe(false)
    search.searchTerm.value = ''
    await nextTick()
    expect([search.items.value.length, canSelect()]).toEqual([20, true])

    search.searchTerm.value = '120'
    slow.release()
    await until(() => search.items.value.length === 1)
    expect(canSelect()).toBe(true)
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
    expect(labels(search)).toEqual(FAILED)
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

/** A window opened and closed once. */
async function closed(options: Partial<SelectSearchOptions<number>> = {}) {
  const openRef = ref(false)
  const { search } = open({ openRef, ...options })
  openRef.value = true
  await until(() => search.isInitialized.value)
  openRef.value = false
  await nextTick()
  return { search, openRef }
}

describe('повторное открытие', () => {
  test('прежний список на экране сразу, свежий — следом; крутилки нет', async () => {
    const { search, openRef } = await closed()
    await server.db.$client.unsafe("insert into tables_people values (200, 'me', 'человек 000')")
    const slow = gate()
    server.intercept = () => slow.hold()
    openRef.value = true
    await until(() => server.hits.length === 2)
    expect(search.items.value).toHaveLength(20)
    expect([search.isLoading.value, search.isSearching.value, search.isInitialized.value]).toEqual([false, true, true])
    await search.loadInitial()

    slow.release()
    await until(() => search.items.value[0]?.value === 200)
  })

  test('после `clearListCache` прежний список не показывается', async () => {
    const { search, openRef } = await closed()
    clearListCache()
    const slow = gate()
    server.intercept = () => slow.hold()
    openRef.value = true
    await until(() => server.hits.length === 2)
    expect(labels(search)).toEqual(['Загрузка…'])
    expect(search.isLoading.value).toBe(true)
    slow.release()
    await until(() => search.items.value.length === 20)
  })

  test('права забрали — прежний список убирается', async () => {
    const { search, openRef } = await closed()
    server.intercept = () => Response.json({ message: 'нет', data: { code: 'FORBIDDEN' } }, { status: 403 })
    openRef.value = true
    await until(() => search.failure.value !== undefined)
    /* Retrying doesn't cure a permission refusal. */
    expect(labels(search)).toEqual(['Нет доступа к списку'])
    expect(search.isInitialized.value).toBe(false)
  })

  test('права на список забрали, а названия выбранного страница дала сама — они остаются', async () => {
    const modelValue = ref<number>()
    const { search } = open({ modelValue })
    search.setSelected({ value: 500, label: 'из записи' })
    server.intercept = () => Response.json({ message: 'нет', data: { code: 'FORBIDDEN' } }, { status: 403 })
    await search.loadInitial()
    expect(labels(search)).toEqual(['из записи', 'Нет доступа к списку'])
    expect(search.selected.value).toEqual({ value: 500, label: 'из записи' })
  })

  test('крестик `USelectMenu` шлёт `null` — выбор снят', async () => {
    const modelValue = ref<number | undefined>(7)
    const { search } = open({ modelValue })
    await search.loadInitial()
    Reflect.set(search.selected, 'value', null)
    expect([search.selected.value, modelValue.value]).toEqual([undefined, undefined])
  })

  test('отказ без прежнего списка — не «выдача есть»; следующее открытие пробует снова', async () => {
    server.intercept = () => Response.json({ message: 'нет' }, { status: 500 })
    const openRef = ref(false)
    const { search } = open({ openRef })
    openRef.value = true
    await until(() => search.failure.value !== undefined)
    expect([search.isInitialized.value, search.isLoading.value]).toEqual([false, false])

    server.intercept = undefined
    openRef.value = false
    await nextTick()
    openRef.value = true
    await until(() => search.isInitialized.value)
    expect(search.failure.value).toBeUndefined()
    expect(search.items.value).toHaveLength(20)
  })

  test('значение формы открытие не стирает: ни прежнее, ни новое, положенное вместе с открытием', async () => {
    const modelValue = ref<number | number[] | undefined>()
    const { search, openRef } = await closed({ modelValue })

    /* Editing a record: the value and the opening in the same tick. */
    modelValue.value = 120
    openRef.value = true
    await named(search)
    await settle()
    expect([modelValue.value, search.selected.value]).toEqual([120, { value: 120, label: 'человек 120' }])
    expect(askedIds()).toEqual(['120'])

    openRef.value = false
    await nextTick()
    openRef.value = true
    modelValue.value = 130
    await until(() => search.selected.value?.value === 130)
    await settle()
    expect(modelValue.value).toBe(130)
    expect(askedIds()).toEqual(['120', '130'])

    /* The same record again: the label is already known. */
    openRef.value = false
    await nextTick()
    openRef.value = true
    await nextTick()
    await settle()
    expect([modelValue.value, search.selected.value?.label]).toEqual([130, 'человек 130'])
    expect(askedIds()).toEqual(['120', '130'])

    /* The form was reset: there is no selection. */
    openRef.value = false
    modelValue.value = undefined
    await nextTick()
    openRef.value = true
    await settle()
    expect(search.selected.value).toBeUndefined()
  })

  test('a closed list whose field is filled by the form asks for that name alone, and says it', async () => {
    const modelValue = ref<number>()
    const { search } = open({ modelValue, openRef: ref(false) })
    await settle()
    expect(server.hits).toHaveLength(0)
    modelValue.value = 120
    await named(search)
    expect(search.selected.value?.label).toBe('человек 120')
    expect(askedIds()).toEqual(['120'])
    expect(server.hits).toHaveLength(1)
  })

  test('смена аккаунта: подпись прежнего читается заново с новыми правами', async () => {
    const modelValue = ref<number | number[] | undefined>(120)
    const openRef = ref(false)
    const { search } = open({ modelValue, openRef })
    openRef.value = true
    await named(search)
    openRef.value = false
    await nextTick()

    clearListCache()
    await server.db.$client.unsafe("update tables_people set owner_id = 'other' where id = 120")
    openRef.value = true
    await until(() => search.selected.value?.label === 'Нет в списке')
    expect(search.items.value.map((item) => item.label)).not.toContain('человек 120')
    expect(modelValue.value).toBe(120)
  })

  test('выбор вызовом сразу после открытия сильнее значения модели, которую открытие догоняет', async () => {
    const modelValue = ref<number | number[] | undefined>(3)
    const openRef = ref(false)
    const { search } = open({ modelValue, openRef })
    const list = gate()
    const one = gate()
    server.intercept = (url) => (url.searchParams.has('selectedIds') ? one.hold() : list.hold())
    openRef.value = true
    await nextTick()
    const picked = search.setSelectedByValue(140)
    await until(() => server.hits.length === 2)
    list.release()
    await until(() => search.isInitialized.value)
    await settle()
    one.release()
    await picked
    expect([modelValue.value, search.selected.value?.value]).toEqual([140, 140])
  })

  test('форма выбор не приняла (модель не меняется) — выбрано то, что в форме', async () => {
    const stored = ref(3)
    const modelValue = computed<number | number[] | undefined>({ get: () => stored.value, set: () => {} })
    const { search } = open({ modelValue, immediate: true })
    await named(search)
    search.selected.value = { value: 5, label: 'человек 005' }
    expect(search.selected.value?.value).toBe(3)
    stored.value = 4
    expect(search.selected.value).toEqual({ value: 4, label: 'человек 004' })
  })
})

describe('модель формы — в обе стороны', () => {
  test("`''` и `null` — «не выбрано»: ни запроса, ни «нет в списке», значение формы цело", async () => {
    const form = { endpoint: '/api/people', initialLimit: 20, immediate: true }
    type Model = string | number | (string | number)[] | null | undefined
    for (const blank of ['', null]) {
      const modelValue = ref<Model>(blank)
      const { search } = run(() => useSelectSearch<string | number>({ ...form, modelValue }))
      await search.loadInitial()
      await settle()
      expect(search.selected.value).toBeUndefined()
      expect(modelValue.value).toBe(blank)
      await search.setSelectedByValue(blank)
      expect(search.selected.value).toBeUndefined()
    }
    const modelValue = ref<Model>([''])
    const { search } = run(() => useSelectSearch<string | number>({ ...form, modelValue, multiple: true }))
    await search.loadInitial()
    await settle()
    expect(search.selected.value).toEqual([])
    await search.setSelectedByValue([2, ''])
    expect(modelValue.value).toEqual([2])
    expect(askedIds()).toEqual([])
  })

  test('запись пришла позже списка: значение из выдачи берётся без запроса, дальше неё — по `selectedIds`', async () => {
    const modelValue = ref<number | number[] | undefined>()
    const { search } = open({ modelValue, immediate: true })
    await search.loadInitial()

    modelValue.value = 3
    expect(search.selected.value).toEqual({ value: 3, label: 'человек 003' })

    modelValue.value = 120
    expect(search.selected.value).toEqual({ value: 120, label: 'Загрузка…' })
    await named(search)
    expect(search.selected.value?.label).toBe('человек 120')
    expect(modelValue.value).toBe(120)
    expect(askedIds()).toEqual(['120'])

    modelValue.value = undefined
    await nextTick()
    expect(search.selected.value).toBeUndefined()
  })

  test('значение в модели до первой выдачи и без `immediate` подписывается', async () => {
    const modelValue = ref<number | number[] | undefined>([2, 120])
    const { search } = many({ modelValue })
    expect(search.selected.value.map((item) => item.label)).toEqual(['Загрузка…', 'Загрузка…'])
    await until(() => search.selected.value[0]?.label !== 'Загрузка…')
    expect(search.selected.value.map((item) => item.label)).toEqual(['человек 002', 'человек 120'])
    expect(server.hits.length).toBe(1)
  })

  test('выбранное человеком по `selectedIds` не спрашивается, а то же значение из модели и вызовом — один запрос', async () => {
    const modelValue = ref<number | number[] | undefined>()
    const { search } = open({ modelValue })
    await search.loadInitial()
    search.selected.value = { value: 140, label: 'человек 140' }
    await settle()
    expect([modelValue.value, askedIds()]).toEqual([140, []])

    modelValue.value = 130
    await search.setSelectedByValue(130)
    await settle()
    expect(search.selected.value?.label).toBe('человек 130')
    expect(askedIds()).toEqual(['130'])
  })

  test('модель вернули, пока читалась подпись другого значения: поздний ответ её не перетирает', async () => {
    const modelValue = ref<number | number[] | undefined>(3)
    const { search } = open({ modelValue, immediate: true })
    await named(search)
    const slow = gate()
    server.intercept = () => slow.hold()
    modelValue.value = 120
    await until(() => server.hits.length === 2)
    modelValue.value = 3
    slow.release()
    await settle()
    expect([modelValue.value, search.selected.value]).toEqual([3, { value: 3, label: 'человек 003' }])
  })

  test('`reset` и выбор следом: чистка модели не отменяет чтение подписи', async () => {
    const modelValue = ref<number | number[] | undefined>(3)
    const { search } = open({ modelValue, immediate: true })
    await named(search)
    search.reset()
    await search.setSelectedByValue(130)
    expect([modelValue.value, search.selected.value?.value]).toEqual([130, 130])
  })
})

describe('закрытое окно', () => {
  test('запись пришла, а окно закрыто — ни запроса; открыли — подпись на месте', async () => {
    const model = ref<number>()
    const openRef = ref(false)
    const { search } = open({ openRef, modelValue: model })
    model.value = 120
    await settle()
    expect(server.hits.length).toBe(0)

    openRef.value = true
    await named(search)
    expect(search.selected.value).toEqual({ value: 120, label: 'человек 120' })
    expect(model.value).toBe(120)
  })

  test('селект с `immediate` на экране и при закрытом списке: новое значение подписано', async () => {
    const model = ref<number>()
    const { search } = open({ openRef: ref(false), modelValue: model, immediate: true })
    await until(() => search.isInitialized.value)
    model.value = 120
    await named(search)
    expect(search.selected.value).toEqual({ value: 120, label: 'человек 120' })
  })
})

describe('выбранное и форма', () => {
  test('выбор раньше, чем пришли названия: прежнее выбранное на месте', async () => {
    const slow = gate()
    server.intercept = (url) => (url.searchParams.has('selectedIds') ? slow.hold() : undefined)
    const modelValue = ref<number | number[] | undefined>([2, 130])
    const { search } = many({ modelValue, immediate: true })
    await search.loadInitial()
    await until(() => askedIds().length === 1)
    /* The field returns everything selected along with the new item, and the placeholders in it don't count as names. */
    search.selected.value = [...search.selected.value, { value: 7, label: 'человек 007' }]
    expect(modelValue.value).toEqual([2, 130, 7])
    slow.release()
    await until(() => search.selected.value.every(({ label }) => label !== 'Загрузка…'))
    expect(search.selected.value.map(({ label }) => label)).toEqual(['человек 002', 'человек 130', 'человек 007'])
  })

  test('значение строкой из адреса становится таким, как в выдаче: поле ищет вариант строгим равенством', async () => {
    const modelValue = ref<string | number | (string | number)[] | null | undefined>('3')
    const { search } = run(() =>
      useSelectSearch<string | number>({ endpoint: '/api/people', initialLimit: 20, modelValue, immediate: true }),
    )
    await search.loadInitial()
    expect(modelValue.value).toBe(3)
  })

  test('значение дальше первой выдачи дочитывается по selectedIds, модель формы цела', async () => {
    const modelValue = ref<number | number[] | undefined>(120)
    const { search } = open({ modelValue, immediate: true })
    await named(search)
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

    /* The window was closed and opened with nothing selected: the value before and after the reset is the same `undefined`. */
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

describe('labelOf: слова чужого значения', () => {
  test('известное — сразу и без запроса, пустое — пустая строка', async () => {
    const { search } = open()
    await search.loadInitial()
    expect(search.labelOf(3)).toBe('человек 003')
    expect([search.labelOf(null), search.labelOf(undefined)]).toEqual(['', ''])
    expect(askedIds()).toEqual([])
  })

  test('дальше первой выдачи: дочитано одним запросом, слово появляется само', async () => {
    const { search, scope } = open()
    const label = scope.run(() => computed(() => search.labelOf(120)))!
    expect([label.value, search.labelOf(120), search.labelOf(120)]).toEqual([undefined, undefined, undefined])
    await until(() => label.value !== undefined)
    expect(label.value).toBe('человек 120')
    expect(askedIds()).toEqual(['120'])
    expect(search.selected.value).toBeUndefined()
  })

  test('список значений — через запятую, спрошены только неизвестные', async () => {
    const { search } = many()
    await search.loadInitial()
    expect(search.labelOf([2, 130, 131])).toBeUndefined()
    await until(() => search.labelOf([2, 130, 131]) !== undefined)
    expect(search.labelOf([2, 130, 131])).toBe('человек 002, человек 130, человек 131')
    expect(askedIds()).toEqual(['130,131'])
  })

  test('сервер лежит: шаблон, нарисованный двадцать раз, спрашивает один; ожил — отвечает повтор полоски', async () => {
    server.intercept = () => Response.json({ message: 'нет' }, { status: 500 })
    const { search } = open()
    expect(search.labelOf(120)).toBeUndefined()
    await until(() => [...directReads].at(-1)?.error() !== undefined)
    for (let draw = 0; draw < 20; draw += 1) expect(search.labelOf(120)).toBeUndefined()
    expect(askedIds()).toEqual(['120'])

    server.intercept = undefined
    await [...directReads].at(-1)!.retry(false)
    await until(() => search.labelOf(120) === 'человек 120')
    expect([...directReads].at(-1)!.error()).toBeUndefined()
  })

  test('отказ без сети: сеть вернулась — следующий вопрос спрашивает, не дожидаясь срока', async () => {
    offline()
    const { search } = open({ request: () => Promise.reject(new TypeError('Failed to fetch')) })
    search.labelOf(120)
    await until(() => [...directReads].at(-1)?.error() !== undefined)
    let asked = 0
    const again = open({
      request: () => {
        asked += 1
        return Promise.reject(new TypeError('Failed to fetch'))
      },
    }).search
    again.labelOf(120)
    await until(() => [...directReads].at(-1)?.error() !== undefined)
    again.labelOf(120)
    expect(asked).toBe(1)
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    again.labelOf(120)
    expect(asked).toBe(2)
  })

  test('записи, которой ручка не отдаёт, — «Нет в списке», и второй раз её не спрашивают', async () => {
    const { search } = open()
    search.labelOf(150)
    await until(() => search.labelOf(150) !== undefined)
    expect(search.labelOf(150)).toBe('Нет в списке')
    await settle()
    expect(askedIds()).toEqual(['150'])
  })

  test('прочитанное прежним человеком новому не показывается, и поздний ответ тоже', async () => {
    const { search } = open()
    await search.loadInitial()
    search.labelOf(120)
    await until(() => search.labelOf(120) !== undefined)
    const [former, latter] = [gate(), gate()]
    const held = [former, latter, latter]
    server.intercept = (url) => (url.searchParams.has('selectedIds') ? held.shift()?.hold() : undefined)
    search.labelOf(121)
    await until(() => server.hits.length === 3)

    clearListCache()
    expect([search.labelOf(3), search.labelOf(120)]).toEqual([undefined, undefined])
    search.reset()
    expect([search.labelOf(120), search.labelOf(121)]).toEqual([undefined, undefined])
    former.release()
    await settle()
    expect(search.labelOf(121)).toBeUndefined()

    latter.release()
    await until(() => search.labelOf(121) !== undefined)
    expect(search.labelOf(121)).toBe('человек 121')
  })
})

describe('ожидание и сбой выдачи — строкой списка', () => {
  const down = () => Response.json({ message: 'нет' }, { status: 500 })

  test('первая выдача ещё едет: «Загрузка…», а не «Нет данных»; после сбоя «Повторить» — снова она', async () => {
    const { search } = open()
    const [first, second] = [gate(), gate()]
    server.intercept = () => first.hold()
    void search.loadInitial()
    await until(() => server.hits.length === 1)
    expect(labels(search)).toEqual(['Загрузка…'])
    server.intercept = down
    first.release()
    search.reset()
    await search.loadInitial()
    expect(labels(search)).toEqual(FAILED)

    server.intercept = () => second.hold()
    search.items.value.at(-1)!.onSelect!(new Event('select', { cancelable: true }))
    await until(() => labels(search).at(-1) === 'Загрузка…')
    second.release()
    await until(() => search.items.value.length === 20)
  })

  test('`options` — только варианты: первый из них годится формой по умолчанию', async () => {
    const { search } = open()
    server.intercept = down
    await search.loadInitial()
    expect(search.items.value).toHaveLength(FAILED.length)
    expect(search.options.value).toEqual([])
    server.intercept = undefined
    search.reset()
    await search.loadInitial()
    expect(search.options.value).toEqual(search.items.value)
    expect(search.options.value).toHaveLength(20)
  })

  test('сменился родитель зависимого списка: варианты прежнего убраны сразу, а не после ответа', async () => {
    const parent = ref(1)
    const { search } = open({ queryParams: () => ({ parent: parent.value }) })
    await search.loadInitial()
    const slow = gate()
    server.intercept = () => slow.hold()
    parent.value = 2
    await until(() => server.hits.length === 2)
    expect(labels(search)).toEqual(['Загрузка…'])
    expect(search.options.value).toEqual([])
    slow.release()
    await until(() => search.options.value.length === 20)
  })

  test('подпись выбранного не дочиталась -> её спрашивает следующая удачная выдача', async () => {
    const form = ref<number>()
    const { search } = open({ modelValue: form })
    server.intercept = down
    form.value = 120
    await until(() => labels(search).includes('Не загружено'))
    server.intercept = undefined
    await search.loadInitial()
    await until(() => labels(search).includes('человек 120'))
    expect(form.value).toBe(120)
  })

  test('список ещё не приходил: выбранное на месте, следом слова о сбое; «Повторить» читает заново', async () => {
    const form = ref<number>()
    const { search } = open({ modelValue: form })
    search.setSelected({ value: 7, label: 'человек 007' })
    server.intercept = down
    await search.loadInitial()
    expect(labels(search)).toEqual(['человек 007', ...FAILED])

    server.intercept = undefined
    const event = new Event('select', { cancelable: true })
    search.items.value.at(-1)!.onSelect!(event)
    await until(() => search.items.value.length === 20)
    expect(event.defaultPrevented, 'иначе список закрылся бы, а строка стала бы выбором').toBe(true)
    expect(form.value).toBe(7)
  })

  test('поле пустое: поиск варианта по его значению не находит слова о сбое', async () => {
    const form = ref<number>()
    const { search } = open({ modelValue: form })
    server.intercept = down
    await search.loadInitial()
    expect(search.items.value).toHaveLength(FAILED.length)
    expect(search.items.value.find(({ value }) => value === form.value)).toBeUndefined()
  })

  test('упал поиск: прежний список за ответ на набранное не выдаётся; стёрли — он снова на месте', async () => {
    const { search } = open({ searchDebounce: 0 })
    await search.loadInitial()
    server.intercept = down
    search.searchTerm.value = '12'
    await until(() => search.failure.value !== undefined)
    expect(labels(search)).toEqual(FAILED)
    search.searchTerm.value = ''
    await nextTick()
    expect(search.items.value).toHaveLength(20)
  })

  test('сервер ожил, «Повторить» — «Не загружено» сменилось названием, и в выдаче и вне её', async () => {
    const modelValue = ref<number | number[] | undefined>([3, 120])
    server.intercept = down
    const { search } = many({ modelValue, immediate: true })
    await until(() => search.selected.value.every(({ label }) => label === 'Не загружено'))
    server.intercept = undefined
    await search.retry()
    await until(() => search.selected.value.every(({ label }) => label !== 'Не загружено' && label !== 'Загрузка…'))
    expect(search.selected.value.map(({ label }) => label)).toEqual(['человек 003', 'человек 120'])
    expect(search.labelOf(120)).toBe('человек 120')
    expect(modelValue.value).toEqual([3, 120])
  })

  test('выдача цела, а название не прочиталось -> об этом знает полоска, и её повтор спрашивает только его', async () => {
    const modelValue = ref<number | number[] | undefined>(120)
    server.intercept = (url) => (url.searchParams.has('selectedIds') ? down() : undefined)
    const { search } = open({ modelValue, immediate: true })
    await named(search)
    expect(search.selected.value?.label).toBe('Не загружено')
    const reading = [...directReads].at(-1)!
    expect(reading.error()).toBeDefined()
    server.intercept = undefined
    const before = server.hits.length
    await reading.retry(false)
    expect(server.hits.length).toBe(before + 1)
    expect(search.selected.value?.label).toBe('человек 120')
    expect(reading.error()).toBeUndefined()
  })

  test('найденное поиском не выдаёт себя за весь список: поиск стёрли, а выдача снова упала', async () => {
    const { search } = open({ searchDebounce: 0 })
    server.intercept = (url) => (url.searchParams.has('search') ? undefined : down())
    await search.loadInitial()
    search.searchTerm.value = '120'
    await until(() => labels(search)[0] === 'человек 120')
    search.searchTerm.value = ''
    await until(() => labels(search)[0] === FAILED[0])
    expect(labels(search)).toEqual(FAILED)
  })

  test('упал поиск, нажали «Повторить» -> «Загрузка…», а не те же слова о сбое', async () => {
    const { search } = open({ searchDebounce: 0 })
    await search.loadInitial()
    server.intercept = down
    search.searchTerm.value = '12'
    await until(() => search.failure.value !== undefined)
    const slow = gate()
    server.intercept = () => slow.hold()
    void search.retry()
    await until(() => search.isLoading.value)
    expect(labels(search)).toEqual(['Не удалось загрузить список', 'Загрузка…'])
    slow.release()
    await until(() => labels(search)[0] === 'человек 012')
  })

  test('ответ после «Повторить» пришёл мигом -> полсекунды на том же месте строка, которую не выбрать', async () => {
    server.intercept = down
    const { search } = open()
    await search.loadInitial()
    server.intercept = undefined
    search.items.value.at(-1)!.onSelect!(new Event('select', { cancelable: true }))
    await until(() => search.isInitialized.value)
    expect(search.options.value).toHaveLength(20)
    expect(labels(search)).toEqual(['Не удалось загрузить список', 'Загрузка…'])
    expect(search.items.value.every(({ type }) => type === 'label')).toBe(true)
    await until(() => search.items.value.length === 20)
  })

  test('страница говорит о сбое сама -> список молчит', async () => {
    const { search } = open({ ownFailure: true })
    server.intercept = down
    await search.loadInitial()
    expect(search.items.value).toEqual([])
  })
})
