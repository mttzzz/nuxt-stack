import { afterEach, expect, test } from 'bun:test'

import { effectScope, type EffectScope, nextTick, readonly, ref, shallowRef } from 'vue'

import { createAppError } from '../../src/errors/server.ts'
import { type EditFormOptions, useEditForm } from '../../src/forms/index.ts'

interface User {
  id: number
  name: string
  phone: string | null
  tags: string[]
  updatedAt: string
}

const at = (second: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString()
const user = (fields: Partial<User> = {}): User => ({
  id: 1,
  name: 'Анна',
  phone: '100',
  tags: ['a'],
  updatedAt: at(1),
  ...fields,
})
const fields = (row: User | undefined) => ({
  name: row?.name ?? '',
  phone: row?.phone ?? null,
  tags: row?.tags ?? [],
})

let scope: EffectScope | undefined
afterEach(() => scope?.stop())

function open(first: User | undefined, options: Partial<EditFormOptions<User, ReturnType<typeof fields>>> = {}) {
  const row = shallowRef(first)
  scope = effectScope()
  const form = scope.run(() => useEditForm({ record: () => row.value, fields, ...options }))!
  return { form, row }
}

/** Ручка, которая пишет присланное поверх своей строки и сверяет `updatedAt`, как `assertNotStale`. */
function server(first: User) {
  const state = { row: first, bodies: [] as object[] }
  let clock = 10
  return {
    state,
    edit(changes: Partial<User>): User {
      clock += 1
      state.row = { ...state.row, ...changes, updatedAt: at(clock) }
      return state.row
    },
    async patch(changes: object, updatedAt: unknown): Promise<User> {
      state.bodies.push(changes)
      if (updatedAt !== state.row.updatedAt) {
        throw createAppError({ statusCode: 409, message: 'Запись изменена', code: 'STALE_RECORD' })
      }
      return this.edit(changes)
    },
  }
}

test('уходит только изменённое: старая строка на экране ничего не возвращает', async () => {
  const api = server(user())
  api.edit({ phone: '200' })
  /* Форма открылась раньше, чем перечиталась таблица. */
  const { form } = open({ ...user(), updatedAt: api.state.row.updatedAt })
  form.state.name = 'Борис'

  await form.save((changes, version) => api.patch(changes, version))

  expect(api.state.bodies).toEqual([{ name: 'Борис' }])
  expect(api.state.row).toMatchObject({ name: 'Борис', phone: '200' })
  expect(form.state.phone).toBe('200')
  expect(form.isChanged.value).toBe(false)
})

test('новые данные под открытой формой: набранное на месте, остальное обновилось, сохранение проходит', async () => {
  const api = server(user())
  const { form, row } = open(user())
  form.state.name = 'Борис'
  row.value = api.edit({ phone: '200', tags: ['b'] })
  await nextTick()

  expect(form.state).toEqual({ name: 'Борис', phone: '200', tags: ['b'] })
  expect(form.changes()).toEqual({ name: 'Борис' })
  await form.save((changes, version) => api.patch(changes, version))
  expect(api.state.row).toMatchObject({ name: 'Борис', phone: '200' })
})

test('коллега изменил то же поле: сервер отказывает, набранное цело, второе «Сохранить» — уже решение человека', async () => {
  const api = server(user())
  const { form, row } = open(user())
  form.state.name = 'Борис'
  row.value = api.edit({ name: 'Вера' })
  await nextTick()
  /* Следующее чтение без спора о том не забывает. */
  row.value = api.edit({ phone: '300' })
  await nextTick()

  const save = () => form.save((changes, version) => api.patch(changes, version))
  await expect(save()).rejects.toThrow('Запись изменена')
  expect(form.state).toMatchObject({ name: 'Борис', phone: '300' })
  await save()
  expect(api.state.row).toMatchObject({ name: 'Борис', phone: '300' })
})

test('два сохранения подряд: `updatedAt` — из ответа, а чтение, начатое до записи, прежнего не возвращает', async () => {
  const api = server(user())
  const { form, row } = open(user())
  form.state.name = 'Борис'
  await form.save((changes, version) => api.patch(changes, version))
  row.value = user()
  await nextTick()
  expect(form.state.name).toBe('Борис')

  form.state.phone = '300'
  await form.save((changes, version) => api.patch(changes, version))
  expect(api.state.bodies).toEqual([{ name: 'Борис' }, { phone: '300' }])
  expect(api.state.row).toMatchObject({ name: 'Борис', phone: '300' })
})

test('второе сохранение ждёт первого и не шлёт его поля', async () => {
  const api = server(user())
  const { form } = open(user())
  const slow = Promise.withResolvers<void>()
  form.state.name = 'Борис'
  const first = form.save(async (changes, version) => {
    await slow.promise
    return api.patch(changes, version)
  })
  await nextTick()
  form.state.phone = '300'
  const second = form.save((changes, version) => api.patch(changes, version))
  await Bun.sleep(5)
  expect(api.state.bodies).toEqual([])
  slow.resolve()
  await Promise.all([first, second])

  expect(api.state.bodies).toEqual([{ name: 'Борис' }, { phone: '300' }])
})

test('набранное, пока запрос летел, остаётся; обрезанное сервером — не набранное', async () => {
  const { form } = open(user())
  form.state.name = 'Борис '
  await form.save(async () => {
    form.state.phone = '300'
    return user({ name: 'Борис', updatedAt: at(5) })
  })

  expect(form.state).toMatchObject({ name: 'Борис', phone: '300' })
  expect(form.changes()).toEqual({ phone: '300' })
})

test('правка коллеги доехала раньше ответа: ответ её не откатывает', async () => {
  const { form, row } = open(user())
  form.state.name = 'Борис'
  await form.save(async () => {
    row.value = user({ name: 'Борис', phone: '400', updatedAt: at(9) })
    await nextTick()
    return user({ name: 'Борис', updatedAt: at(8) })
  })

  expect(form.state).toMatchObject({ name: 'Борис', phone: '400' })
  let seen: unknown
  await form.save(async (_changes, version) => {
    seen = version
  })
  expect(seen).toBe(at(9))
})

test('ответ — часть записи или ничего: форма продолжает с того, что отправила', async () => {
  const { form } = open(user())
  form.state.name = 'Борис'
  await form.save(async () => ({ name: 'Борис', updatedAt: at(5) }))
  expect(form.state).toEqual({ name: 'Борис', phone: '100', tags: ['a'] })
  form.state.phone = null
  await form.save(async (changes, version) => {
    expect([changes, version]).toEqual([{ phone: null }, at(5)])
  })
  expect(form.isChanged.value).toBe(false)
})

test('сбой оставляет набранное и не держит следующее сохранение', async () => {
  const { form } = open(user())
  form.state.name = 'Борис'
  await expect(form.save(() => Promise.reject(new TypeError('Failed to fetch')))).rejects.toThrow('Failed to fetch')
  expect(form.changes()).toEqual({ name: 'Борис' })
  await form.save(async () => user({ name: 'Борис', updatedAt: at(5) }))
  expect(form.isChanged.value).toBe(false)
})

test('списки правятся на месте: запись в кеше цела, порядок и состав — изменение, та же выборка — нет', () => {
  const row = user({ tags: ['a', 'b'] })
  const { form } = open(readonly(row) as User)
  form.state.tags.push('c')
  expect(row.tags).toEqual(['a', 'b'])
  expect(form.changes()).toEqual({ tags: ['a', 'b', 'c'] })
  form.state.tags = ['a', 'b']
  expect(form.changes()).toEqual({})
})

test('очищенное до `undefined` уходит как null, а пустое и так — не изменение', () => {
  const { form } = open(user())
  Object.assign(form.state, { phone: undefined })
  expect(form.changes()).toEqual({ phone: null })

  const { form: empty } = open(user({ phone: null }))
  Object.assign(empty.state, { phone: undefined })
  expect(empty.changes()).toEqual({})
})

test('другая запись заполняет форму заново, пропавшая — оставляет как есть', async () => {
  const { form, row } = open(user())
  form.state.name = 'Борис'
  row.value = undefined
  await nextTick()
  expect(form.state.name).toBe('Борис')
  row.value = user({ id: 2, name: 'Вера' })
  await nextTick()
  expect(form.state.name).toBe('Вера')
  expect(form.changes()).toEqual({})
})

test('окно: каждое открытие — свежая запись, набранное в закрытом забыто; без записи — пустая форма', async () => {
  const isOpen = ref(true)
  const { form, row } = open(user(), { open: isOpen })
  form.state.name = 'Борис'
  isOpen.value = false
  await nextTick()
  isOpen.value = true
  await nextTick()
  expect(form.state.name).toBe('Анна')

  isOpen.value = false
  row.value = undefined
  await nextTick()
  isOpen.value = true
  await nextTick()
  expect(form.state).toEqual({ name: '', phone: null, tags: [] })
})

test('ответ для прежней записи в форму другой не попадает', async () => {
  const { form, row } = open(user())
  form.state.name = 'Борис'
  await form.save(async () => {
    row.value = user({ id: 2, name: 'Вера' })
    await nextTick()
    return user({ name: 'Борис', updatedAt: at(5) })
  })
  expect(form.state.name).toBe('Вера')
  expect(form.isChanged.value).toBe(false)
})

test('reset забывает набранное', () => {
  const { form } = open(user())
  form.state.name = 'Борис'
  expect(form.isChanged.value).toBe(true)
  form.reset()
  expect([form.state.name, form.isChanged.value]).toEqual(['Анна', false])
})
