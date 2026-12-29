import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { effectScope, type EffectScope, nextTick } from 'vue'

import { directReads } from '../../src/errors/direct-reads.ts'
import {
  type AddressQuery,
  type FilterDefinition,
  filterLabel,
  type Filters,
  foreignQuery,
  parseFilters,
  type RouteLike,
  serializeFilters,
  useFilters,
  useList,
} from '../../src/tables/index.ts'
import { gate, openTablesServer, settle, until } from './server.ts'

/* URL parsing and labels are pure functions; state uses tab memory and labels from a real select endpoint. */

const server = await openTablesServer(90)
afterAll(() => server.stop())

const memory = new Map<string, string>()
/* Browser storage: bun does not have it. */
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  },
})

const scopes: EffectScope[] = []
beforeEach(async () => {
  memory.clear()
  await server.reset()
})
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
})

const definitions: FilterDefinition[] = [
  {
    key: 'status',
    label: 'Статус',
    type: 'select',
    defaultValue: ['open'],
    options: [
      { label: 'Открыта', value: 'open' },
      { label: 'Готова', value: 'done' },
      { label: 'Номер', value: 7 },
    ],
  },
  { key: 'date', label: 'Дата', type: 'date-range' },
  { key: 'paid', label: 'Оплачено', type: 'boolean' },
  { key: 'sum', label: 'Сумма', type: 'number-range', numberLabel: 'руб.' },
  { key: 'code', label: 'Код', type: 'text' },
  { key: 'days', label: 'Дней', type: 'number' },
]

const full: Record<string, string> = {
  status: 'open,done',
  dateFrom: '2026-01-01',
  dateTo: '2026-02-28',
  paid: 'false',
  sumMin: '10.5',
  sumMax: '20',
  code: 'A-1',
  days: '3',
}

describe('адрес', () => {
  test('разбор и запись — туда и обратно у всех типов', () => {
    const values = parseFilters(definitions, full)
    expect(values).toEqual({
      status: ['open', 'done'],
      date: { start: '2026-01-01', end: '2026-02-28' },
      paid: 'false',
      sum: { min: '10.5', max: '20' },
      code: 'A-1',
      days: '3',
    })
    expect(serializeFilters(definitions, values)).toEqual(full)
  })

  test('пресет сильнее дат в обе стороны и едет токеном', () => {
    const values = parseFilters(definitions, { datePreset: 'today', dateFrom: '2026-01-01' })
    expect(values.date).toEqual({ start: '', end: '', preset: 'today' })
    expect(serializeFilters(definitions, { date: { start: '2026-01-01', end: '', preset: 'prevMonth' } })).toEqual({
      datePreset: 'prevMonth',
    })
  })

  test('свои имена ключей диапазонов', () => {
    const own: FilterDefinition[] = [
      { key: 'created', label: 'Создан', type: 'date-range', dateFromKey: 'from', dateToKey: 'to', datePresetKey: 'p' },
      { key: 'price', label: 'Цена', type: 'number-range', numberMinKey: 'low', numberMaxKey: 'high' },
    ]
    const query = { from: '2026-01-01', low: '1', high: '2' }
    expect(serializeFilters(own, parseFilters(own, query))).toEqual(query)
    expect(parseFilters(own, { p: 'thisYear' }).created).toMatchObject({ preset: 'thisYear' })
  })

  test('мусор из адреса — не фильтр: сервер ответил бы на него отказом', () => {
    const junk = {
      status: '',
      dateFrom: 'вчера',
      dateTo: '2026-02-30',
      datePreset: 'never',
      paid: 'yes',
      sumMin: 'abc',
      sumMax: 'Infinity',
      days: 'три',
    }
    expect(parseFilters(definitions, junk)).toEqual({})
    expect(parseFilters(definitions, { status: ['open', null, 'done'] }).status).toEqual(['open', 'done'])
  })

  test('чужие ключи переживают, свои и названные — нет', () => {
    const query = { tab: 'a', view: null, status: 'x', dateFrom: '2026-01-01', sortBy: 'title', statusTo: '1' }
    expect(foreignQuery(query, definitions, ['sortBy'])).toEqual({ tab: 'a', view: null, statusTo: '1' })
  })
})

const byKey = (key: string) => definitions.find((definition) => definition.key === key)!

describe('подписи', () => {
  const [status, date, paid] = [byKey('status'), byKey('date'), byKey('paid')]
  const [sum, code, days] = [byKey('sum'), byKey('code'), byKey('days')]

  test('диапазоны, пресет, да/нет, текст и число', () => {
    expect(filterLabel(date, { start: '2026-01-01', end: '2026-01-31' })).toBe('01.01.2026 — 31.01.2026')
    expect(filterLabel(date, { start: '0999-01-05', end: '' })).toBe('от 05.01.0999')
    expect(filterLabel(date, { start: '', end: '2026-01-31' })).toBe('до 31.01.2026')
    expect(filterLabel(date, { start: '', end: '', preset: 'last7d' })).toBe('Последние 7 дней')
    expect(filterLabel(date, { start: '', end: '' })).toBe('Выбрать...')
    expect(filterLabel(sum, { min: '10', max: '20' })).toBe('10 — 20 руб.')
    expect(filterLabel(sum, { min: '10', max: '' })).toBe('от 10 руб.')
    expect(filterLabel(sum, { min: '1000', max: '1234567.5' })).toBe('1\u00A0000 — 1\u00A0234\u00A0567,5 руб.')
    expect([filterLabel(paid, 'true'), filterLabel(paid, 'false'), filterLabel(paid, '')]).toEqual([
      'Да',
      'Нет',
      'Любое',
    ])
    expect(filterLabel(code, 'x'.repeat(30)), 'the chip cuts it, and its tooltip has it whole').toBe('x'.repeat(30))
    expect(filterLabel(days, '3')).toBe('3')
    /* A number without a unit may be an identifying number: digit grouping would distort it. */
    expect(filterLabel(days, '43009001')).toBe('43009001')
    expect(filterLabel({ ...days, numberLabel: 'BYN' } as FilterDefinition, '1000')).toBe('1\u00A0000 BYN')
  })

  test('select называет первое значение и считает остальные, а id не показывает никогда', () => {
    expect(filterLabel(status, ['open'])).toBe('Открыта')
    expect(filterLabel(status, ['done', 'open', '7'])).toBe('Готова +2')
    expect(filterLabel(status, [7])).toBe('Номер')
    expect(filterLabel(status, ['gone', 'open'])).toBe('Нет в списке +1')
    expect(filterLabel(status, [])).toBe('Выбрать...')
    /* The project's options are not there: they are on the way, or without the network will not arrive. */
    const empty: FilterDefinition = { key: 'a', label: 'a', type: 'select', options: () => [] }
    expect(filterLabel(empty, ['secret-id', 'other'])).toBe('Выбрано: 2')

    const remote: FilterDefinition = { key: 'b', label: 'b', type: 'select', asyncOptions: { endpoint: '/x' } }
    expect(filterLabel(remote, ['1'], { 1: 'Анна' })).toBe('Анна')
    expect(filterLabel(remote, ['1'], {}, 'pending')).toBe('Загрузка...')
    expect(filterLabel(remote, ['1'], {}, 'absent')).toBe('Нет в списке')
    expect(filterLabel(remote, ['1'])).toBe('Выбрано: 1')
  })
})

function open(query: AddressQuery = {}, name = 'items', list: FilterDefinition[] = definitions): Filters {
  const route: RouteLike = { name, path: `/${name}/1`, query }
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() => useFilters(list, { route }))!
}

describe('состояние', () => {
  test('значение по умолчанию копируется: правки его не портят, сброс возвращает', () => {
    const filters = open()
    expect(filters.activeFilters.status).toEqual(['open'])
    filters.toggleFilterValue('status', 'done')
    expect(filters.apiFilters.value).toEqual({ status: 'open,done' })
    filters.toggleFilterValue('status', 'open')
    filters.resetFilters()
    expect(filters.activeFilters).toEqual({ status: ['open'] })
    expect(open().activeFilters).toEqual({ status: ['open'] })
    /* A custom panel can append directly to the value. */
    const selected = filters.activeFilters.status
    if (Array.isArray(selected)) selected.push('done')
    filters.resetFilters()
    expect(filters.activeFilters.status).toEqual(['open'])
    expect(definitions[0]!.defaultValue).toEqual(['open'])
  })

  test('адрес сильнее умолчания; добавленный пустой фильтр в запрос не идёт', () => {
    const filters = open({ paid: 'true' })
    expect(filters.activeFilters).toEqual({ paid: 'true' })
    filters.addFilter('date')
    expect(filters.apiFilters.value).toEqual({ paid: 'true' })
    expect(filters.activeTokens.value.map(({ key, valueLabel }) => [key, valueLabel])).toEqual([
      ['date', 'Выбрать...'],
      ['paid', 'Да'],
    ])
    expect(filters.availableFilters.value.map(({ key }) => key)).toEqual(['status', 'sum', 'code', 'days'])
  })

  test('параметры запроса — тот же объект, пока они те же', () => {
    const filters = open()
    const before = filters.apiFilters.value
    filters.addFilter('code')
    expect(filters.apiFilters.value).toBe(before)
  })

  test('зависимый фильтр снимается вместе с родителем по всей цепочке', () => {
    const chain: FilterDefinition[] = [
      { key: 'pipeline', label: 'Воронка', type: 'select', options: [{ label: 'В1', value: '1' }] },
      {
        key: 'stage',
        label: 'Этап',
        type: 'select',
        dependsOn: 'pipeline',
        resolveOptions: (parents) => parents.map((id) => ({ label: `этап воронки ${id}`, value: `${id}0` })),
      },
      { key: 'reason', label: 'Причина', type: 'select', dependsOn: 'stage', options: [] },
    ]
    const filters = open({ pipeline: '1', stage: '10', reason: 'r' }, 'chain', chain)
    expect(filters.activeTokens.value[1]?.valueLabel).toBe('этап воронки 1')
    filters.toggleFilterValue('pipeline', '2')
    expect(filters.activeFilters).toEqual({ pipeline: ['1', '2'] })
  })

  test('смена адреса: ссылка подменяет выборку, ссылка без фильтров возвращает умолчание', () => {
    const filters = open()
    filters.apply({ paid: 'false', tab: 'x' })
    expect(filters.activeFilters).toEqual({ paid: 'false' })
    filters.apply({})
    expect(filters.activeFilters).toEqual({ status: ['open'] })
  })

  test('своя запись в адрес ничего не меняет, пустой чип при чужой смене остаётся', () => {
    const filters = open({ status: 'done' })
    const selected = filters.activeFilters.status
    filters.addFilter('date')
    filters.apply({ status: 'done' })
    expect(filters.activeFilters.status).toBe(selected)
    filters.apply({ status: 'open' })
    expect(filters.activeFilters).toEqual({ status: ['open'], date: { start: '', end: '' } })
  })

  test('память — только когда включена, по имени маршрута, и ссылка без фильтров возвращает запомненное', async () => {
    const filters = open()
    filters.updateFilter('code', 'B')
    await nextTick()
    expect([...memory.keys()]).toEqual([])

    filters.togglePersist(true)
    filters.addFilter('date', { start: '', end: '', preset: 'today' })
    await nextTick()
    expect(memory.get('mega-filter-persist:items')).toBe('1')

    const next = open()
    expect(next.persistEnabled.value).toBe(true)
    expect(next.apiFilters.value).toEqual({ status: 'open', datePreset: 'today', code: 'B' })
    expect(open({}, 'other').apiFilters.value).toEqual({ status: 'open' })
    expect(open({ paid: 'true' }).apiFilters.value, 'адрес сильнее памяти').toEqual({ paid: 'true' })

    next.apply({ paid: 'true' })
    await nextTick()
    expect(next.apiFilters.value).toEqual({ paid: 'true' })
    expect(open().apiFilters.value, 'ссылка запомненное не заменяет').toEqual({
      status: 'open',
      datePreset: 'today',
      code: 'B',
    })
    next.apply({})
    expect(next.apiFilters.value).toEqual({ status: 'open', datePreset: 'today', code: 'B' })

    /* A person's edit on top of a selection from a link is already their choice, and a custom panel
       writes directly to the value. */
    next.apply({ status: 'done' })
    const selected = next.activeFilters.status
    if (Array.isArray(selected)) selected.push('open')
    await nextTick()
    expect(open().apiFilters.value).toEqual({ status: 'done,open' })

    next.togglePersist(false)
    expect([...memory.keys()]).toEqual([])
  })

  test('снятое умолчание — не то же, что неназванное: пустой ключ в адресе и null в памяти', async () => {
    const filters = open()
    expect(filters.addressFilters.value).toEqual({ status: 'open' })
    filters.removeFilter('status')
    expect(filters.apiFilters.value, 'серверу пустой ключ не уходит').toEqual({})
    expect(filters.addressFilters.value).toEqual({ status: '' })

    expect(open({ status: '' }).activeFilters).toEqual({})
    expect(open({ tab: 'x' }).activeFilters, 'про фильтр адрес молчит').toEqual({ status: ['open'] })

    filters.togglePersist(true)
    await nextTick()
    expect(open().activeFilters).toEqual({})

    /* Unchecking all the checkboxes is a choice too. */
    filters.addFilter('status', ['done'])
    await nextTick()
    filters.toggleFilterValue('status', 'done')
    await nextTick()
    expect(open().apiFilters.value).toEqual({})

    filters.resetFilters()
    await nextTick()
    expect(open().apiFilters.value).toEqual({ status: 'open' })
  })

  test('`memoryKey` names the memory of a page: filters saved under the path are not lost', () => {
    memory.set('mega-filter-persist:/items/1', '1')
    memory.set('mega-filter-state:/items/1', '{"status":["done"]}')
    const scope = effectScope()
    scopes.push(scope)
    const list = scope.run(() =>
      useList({
        route: { name: 'items', path: '/items/1', query: {} },
        router: { replace: () => {} },
        url: '/api/items',
        defaultSort: { by: 'id', order: 'desc' },
        filters: definitions,
        memoryKey: '/items/1',
        request: async () => ({ data: [], nextCursor: null }),
      }),
    )!
    expect(list.filters.apiFilters.value).toEqual({ status: 'done' })
  })

  test('испорченная память не ломает и не подсовывает чужую форму', () => {
    memory.set('mega-filter-persist:items', '1')
    for (const saved of ['{', '"x"', 'null', '{"status":{"min":1},"date":5,"sum":["1"],"paid":{},"code":null}']) {
      memory.set('mega-filter-state:items', saved)
      const filters = open()
      expect(filters.apiFilters.value, saved).toEqual({ status: 'open' })
    }
  })
})

const label = (filters: Filters) => filters.activeTokens.value[0]?.valueLabel

describe('подписи с ручки селекта', () => {
  const owner: FilterDefinition[] = [
    { key: 'owner', label: 'Кто', type: 'select', asyncOptions: { endpoint: '/api/people' } },
  ]

  test('значения из адреса подписываются одним запросом; чужая запись — «нет в списке», а не id', async () => {
    const slow = gate()
    server.intercept = () => slow.hold()
    const filters = open({ owner: '3,4' }, 'a', owner)
    expect(label(filters)).toBe('Загрузка...')
    expect(filters.activeTokens.value[0]?.isResolvingLabel).toBe(true)
    slow.release()
    await until(() => label(filters) === 'человек 003 +1')
    expect(server.hits.map((url) => url.searchParams.get('selectedIds'))).toEqual(['3,4'])

    /* 150 belongs to someone else: the endpoint does not return it. */
    filters.updateFilter('owner', ['150'])
    await until(() => label(filters) === 'Нет в списке')
    await settle()
    expect(server.hits.length, 'известное и отсутствующее повторно не спрашиваются').toBe(2)
    filters.updateFilter('owner', ['4', '3', '150'])
    await settle()
    expect(label(filters)).toBe('человек 004 +2')
    expect(server.hits.length).toBe(2)
  })

  test('без сети — число выбранного, а не вечная «загрузка»; сеть вернулась — подписалось', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    server.intercept = () => Response.json({ message: 'нет' }, { status: 503 })
    const filters = open({ owner: '3,4' }, 'b', owner)
    await until(() => label(filters) === 'Выбрано: 2')
    await settle()
    expect(server.hits.length, 'без сети не повторяем').toBe(1)

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    server.intercept = undefined
    dispatchEvent(new Event('online'))
    await until(() => label(filters) === 'человек 003 +1')
  })

  test('сервер упал -> о сбое знает общая полоска, её повтор подписывает; фильтр сняли — говорить не о чем', async () => {
    server.intercept = () => Response.json({ message: 'нет' }, { status: 500 })
    const filters = open({ owner: '3' }, 'd', owner)
    const reading = [...directReads].at(-1)!
    await until(() => reading.error() !== undefined)
    expect([label(filters), filters.activeTokens.value[0]?.missingName]).toEqual(['Выбрано: 1', 'unknown'])
    filters.removeFilter('owner')
    expect(reading.error()).toBeUndefined()
    filters.addFilter('owner', ['3'])
    expect(reading.error()).toBeDefined()

    server.intercept = undefined
    await reading.retry(false)
    expect([label(filters), reading.error()]).toEqual(['человек 003', undefined])
  })

  test('подпись из редактора идёт без запроса', async () => {
    const filters = open({}, 'c', owner)
    filters.addFilter('owner')
    filters.updateLabelCache('owner', 9, 'из редактора')
    filters.toggleFilterValue('owner', 9)
    await settle()
    expect(label(filters)).toBe('из редактора')
    expect(server.hits.length).toBe(0)
  })
})
