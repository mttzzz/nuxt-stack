import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { effectScope, type EffectScope } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import {
  type FilterDefinition,
  type ListAddressOptions,
  type RouteLike,
  useFilters,
  useListAddress,
} from '../../src/tables/index.ts'

/* The selection in the address against the real vue-router. The same in a browser, with history and reload, is in browser.test.ts. */

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  },
})

const definitions: FilterDefinition[] = [
  {
    key: 'status',
    label: 'Статус',
    type: 'select',
    options: [
      { label: 'Открыта', value: 'open' },
      { label: 'Готова', value: 'done' },
    ],
  },
  { key: 'date', label: 'Дата', type: 'date-range', defaultValue: { start: '', end: '', preset: 'thisMonth' } },
]

const scopes: EffectScope[] = []
beforeEach(() => memory.clear())
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
})

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))
async function flush(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await tick()
  }
}

async function open(path: string, options: Partial<ListAddressOptions> = {}, list = definitions) {
  const page = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/items', name: 'items', component: page },
      { path: '/other', name: 'other', component: page },
    ],
  })
  await router.push('/other')
  await router.push(path)
  return { router, ...(await mount(router, options, list)) }
}

async function mount(router: Router, options: Partial<ListAddressOptions>, list = definitions) {
  const route: RouteLike = {
    get path() {
      return router.currentRoute.value.path
    },
    get name() {
      return router.currentRoute.value.name
    },
    get query() {
      return router.currentRoute.value.query
    },
    get hash() {
      return router.currentRoute.value.hash
    },
  }
  const scope = effectScope()
  scopes.push(scope)
  const parts = scope.run(() => {
    const filters = useFilters(list, { route })
    const address = useListAddress({
      route,
      router,
      filters,
      defaultSort: { by: 'createdAt', order: 'desc' },
      sortKeys: ['createdAt', 'title'],
      tabKey: 'kind',
      ...options,
    })
    return { filters, address }
  })!
  await flush()
  return parts
}

const url = (router: Router) => router.currentRoute.value.fullPath

describe('history: «push»', () => {
  const note: FilterDefinition = { key: 'note', label: 'Пометка', type: 'text' }

  test('by default the address is replaced, and «Back» leaves the list', async () => {
    const { router, address } = await open('/items')
    address.setSort('title', 'asc')
    await flush()
    router.back()
    await flush()
    expect(router.currentRoute.value.path).toBe('/other')
  })

  test('a choice is a history entry that «Back» undoes; typing on is one entry', async () => {
    const { router, address, filters } = await open('/items', { history: 'push' }, [...definitions, note])
    const opened = router.currentRoute.value.query
    const act = async (change: () => unknown) => {
      change()
      await flush()
    }
    const back = async () => {
      await act(() => router.back())
      return router.currentRoute.value.query
    }
    await act(() => address.setSort('title', 'asc'))
    for (const text of ['r', 'ro', 'rom']) await act(() => (address.search.value = text))
    await act(() => (address.search.value = 'vas'))
    await act(() => filters.addFilter('note'))
    for (const text of ['1', '12', '125']) await act(() => filters.updateFilter('note', text))

    expect(await back()).not.toHaveProperty('note')
    expect(address.search.value).toBe('vas')
    expect((await back()).search, 'another word is another entry').toBe('rom')
    expect([(await back()).search, router.currentRoute.value.query.sortBy]).toEqual([undefined, 'title'])
    expect(address.search.value).toBe('')
    expect(await back()).toEqual(opened)
    expect(address.sortBy.value).toBe('createdAt')
    await back()
    expect(router.currentRoute.value.path, 'nothing more to undo: the list is left').toBe('/other')
  })
})

describe('запись', () => {
  test('on open it appends the filter defaults but not the default sort; foreign keys and the anchor stay', async () => {
    const { router, address } = await open('/items?view=grid&flag#top')
    expect(router.currentRoute.value.query).toEqual({ view: 'grid', flag: null, datePreset: 'thisMonth' })
    expect(router.currentRoute.value.hash).toBe('#top')
    expect(address.query.value).toEqual({ sortBy: 'createdAt', sortOrder: 'desc', datePreset: 'thisMonth' })
  })

  test('пустой переключатель — «все»: в запрос не уходит ни из адреса, ни со страницы', async () => {
    const { address } = await open('/items?kind=')
    expect(address.tab.value).toBeNull()
    expect(address.query.value).not.toHaveProperty('kind')

    address.tab.value = 'open'
    expect(address.query.value).toHaveProperty('kind', 'open')
    address.tab.value = ''
    expect(address.query.value).not.toHaveProperty('kind')
  })

  test('поиск, вкладка и фильтры — через replace: «Назад» уходит со страницы, а не листает фильтры', async () => {
    const { router, address, filters } = await open('/items?view=grid')
    address.search.value = 'стол'
    address.tab.value = 'a'
    filters.addFilter('status', ['open', 'done'])
    filters.removeFilter('date')
    await flush()
    expect(router.currentRoute.value.query).toEqual({
      view: 'grid',
      search: 'стол',
      kind: 'a',
      status: 'open,done',
    })

    address.search.value = ''
    address.tab.value = null
    await flush()
    expect(Object.keys(router.currentRoute.value.query)).toEqual(['view', 'status'])
    router.back()
    await flush()
    expect(url(router)).toBe('/other')
  })

  test('нечего менять — переходов нет', async () => {
    const { router, address } = await open('/items?sortBy=title&sortOrder=asc&datePreset=today')
    let navigations = 0
    router.afterEach(() => {
      navigations += 1
    })
    address.setSort('title', 'asc')
    await flush()
    expect(navigations).toBe(0)
  })

  test('header clicks: ascending, descending, the list order; only a choice is written; a foreign key is not taken', async () => {
    const foreign = await open('/items?sortBy=password&sortOrder=up')
    expect([foreign.address.sortBy.value, foreign.address.sortOrder.value]).toEqual(['createdAt', 'desc'])
    const { router, address } = await open('/items')
    const seen: string[] = []
    for (const by of ['title', 'title', 'title', 'createdAt', 'createdAt', 'password']) {
      address.toggleSort(by)
      await flush()
      const { sortBy, sortOrder } = router.currentRoute.value.query
      seen.push(typeof sortBy === 'string' ? `${sortBy} ${String(sortOrder)}` : 'default')
    }
    /* The third click on «title» and the second on «createdAt» come back to the default, which leaves the address. */
    expect(seen).toEqual(['title asc', 'title desc', 'default', 'createdAt asc', 'default', 'default'])
    expect(address.sortBy.value).toBe('createdAt')
  })
})

/** A list without filters, with its own single sort key. */
const own = (by: string): Partial<ListAddressOptions> => ({
  filters: undefined,
  sortKeys: [by],
  defaultSort: { by, order: 'asc' },
})

describe('два списка на одной странице', () => {
  test('разные ключи сортировки: каждый держит свою, адрес они друг другу не перебрасывают', async () => {
    const { router, address: first } = await open('/items', own('title'))
    let navigations = 0
    /* Without this, a loop of navigations would not even let the test fail. */
    router.beforeEach(() => {
      navigations += 1
      return navigations < 30
    })
    const { address: second } = await mount(router, own('createdAt'))

    first.setSort('title', 'desc')
    await flush()
    second.setSort('createdAt', 'desc')
    await flush()
    await router.push('/items')
    await flush()
    first.search.value = 'x'
    await flush()

    expect(navigations).toBeLessThan(10)
    expect(second.search.value, 'поиск в адресе общий').toBe('x')
    expect([first.sortBy.value, first.sortOrder.value]).toEqual(['title', 'asc'])
    expect([second.sortBy.value, second.sortOrder.value]).toEqual(['createdAt', 'asc'])

    second.setSort('createdAt', 'desc')
    await flush()
    first.setSort('title', 'desc')
    await flush()
    expect([first.sortOrder.value, second.sortOrder.value], 'чужая сортировка своей не меняет').toEqual([
      'desc',
      'desc',
    ])
    /* The first returns to its default and writes it out: the second keeps its own. */
    first.setSort('title', 'asc')
    await flush()
    expect([first.sortOrder.value, second.sortOrder.value]).toEqual(['asc', 'desc'])
    expect(router.currentRoute.value.query).toMatchObject({ sortBy: 'title', sortOrder: 'asc' })
    /* The second, back on its default, writes its search: the sort of the first stays in the address. */
    second.setSort('createdAt', 'asc')
    await flush()
    first.setSort('title', 'desc')
    await flush()
    second.search.value = 'y'
    await flush()
    expect([first.sortOrder.value, second.sortOrder.value, first.search.value]).toEqual(['desc', 'asc', 'y'])
    expect(router.currentRoute.value.query).toMatchObject({ sortBy: 'title', sortOrder: 'desc', search: 'y' })
    expect(navigations).toBeLessThan(20)
  })
})

describe('the initial tab', () => {
  test('stays out of the address and is asked for; another one, «all», a link and «Back» are named', async () => {
    const { router, address } = await open('/items', { tabInitial: 'a' })
    const named = () => router.currentRoute.value.query.kind
    expect([address.tab.value, address.query.value.kind, named()]).toEqual(['a', 'a', undefined])

    address.tab.value = 'b'
    await flush()
    expect(named()).toBe('b')
    address.tab.value = 'a'
    await flush()
    expect(Object.keys(router.currentRoute.value.query)).not.toContain('kind')
    address.tab.value = ''
    await flush()
    expect(named()).toBe('')
    expect(Object.keys(address.query.value)).not.toContain('kind')

    await router.push('/items?kind=b')
    await flush()
    expect(address.tab.value).toBe('b')
    router.back()
    await flush()
    expect([address.tab.value, named()]).toEqual([null, ''])
    /* The menu link names nothing. */
    await router.push('/items')
    await flush()
    expect(address.tab.value).toBe('a')
    expect(Object.keys(router.currentRoute.value.query)).not.toContain('kind')
  })
})

describe('чтение', () => {
  test('ссылка на ту же таблицу и «Назад» подменяют выборку', async () => {
    const { router, address, filters } = await open('/items?sortBy=title&sortOrder=asc&search=x&status=open')

    await router.push('/items?status=done&kind=b')
    await flush()
    expect(filters.activeFilters).toEqual({ status: ['done'] })
    expect(address.query.value).toEqual({ sortBy: 'createdAt', sortOrder: 'desc', kind: 'b', status: 'done' })
    expect(address.search.value).toBe('')

    router.back()
    await flush()
    expect(filters.activeFilters).toEqual({ status: ['open'] })
    expect(address.query.value).toEqual({ sortBy: 'title', sortOrder: 'asc', search: 'x', status: 'open' })
    expect(address.tab.value).toBeNull()
  })

  test('снятое умолчание остаётся снятым на «Назад» и по ссылке, а меню без памяти открывает как с нуля', async () => {
    const { router, address, filters } = await open('/items')
    filters.removeFilter('date')
    await flush()
    expect(router.currentRoute.value.query.dateFrom).toBe('')
    expect(address.query.value).toEqual({ sortBy: 'createdAt', sortOrder: 'desc' })

    await router.push('/other')
    router.back()
    await flush()
    expect(filters.activeFilters).toEqual({})

    await router.push('/items')
    await flush()
    expect(filters.apiFilters.value).toEqual({ datePreset: 'thisMonth' })

    router.back()
    await flush()
    expect(filters.activeFilters).toEqual({})
  })

  test('меню без параметров — умолчания, и адрес их показывает', async () => {
    const { router, filters } = await open('/items?status=open')
    await router.push('/items')
    await flush()
    expect(filters.apiFilters.value).toEqual({ datePreset: 'thisMonth' })
    expect(router.currentRoute.value.query.datePreset).toBe('thisMonth')
  })

  test('меню без параметров при включённой памяти — запомненные фильтры, а не чистый список', async () => {
    const { router, filters } = await open('/items')
    filters.togglePersist(true)
    filters.addFilter('status', ['done'])
    filters.removeFilter('date')
    await flush()
    await router.push('/items')
    await flush()
    expect(filters.apiFilters.value).toEqual({ status: 'done' })
    expect(router.currentRoute.value.query.status).toBe('done')
  })

  test('уход на другую страницу не пишет в её адрес и не меняет выборку', async () => {
    const { router, address, filters } = await open('/items?status=open&search=x')
    await router.push('/other?search=y&sortBy=title')
    await flush()
    expect(address.search.value).toBe('x')
    expect(filters.apiFilters.value).toEqual({ status: 'open' })
    address.search.value = 'z'
    await flush()
    expect(url(router)).toBe('/other?search=y&sortBy=title')
  })
})
