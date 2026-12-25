import { afterEach, describe, expect, test } from 'bun:test'

import { CalendarDate, Time } from '@internationalized/date'
import { effectScope, type EffectScope, nextTick, readonly, ref, shallowRef } from 'vue'

import { assertNotStale } from '../../src/errors/server.ts'
import { type EditFormOptions, useEditForm } from '../../src/forms/index.ts'

type EditVersion = Date | string | null | undefined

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

/* If the record is already fresh, the form speaks for itself; if not, the server's words ask the user to refresh the data. */
const REFUSED = 'кто-то изменил те же поля'
const STALE = 'Обновите данные'

let scope: EffectScope | undefined
afterEach(() => scope?.stop())

function open(first: User | undefined, options: Partial<EditFormOptions<User, ReturnType<typeof fields>>> = {}) {
  const row = shallowRef(first)
  scope = effectScope()
  const form = scope.run(() => useEditForm({ record: () => row.value, fields, ...options }))!
  return { form, row }
}

/** An endpoint that writes what was sent over its own row and checks `updatedAt`, like `assertNotStale`. */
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
    async patch(changes: object, updatedAt: EditVersion): Promise<User> {
      state.bodies.push(changes)
      assertNotStale(state.row.updatedAt, updatedAt)
      return this.edit(changes)
    },
  }
}

test('уходит только изменённое: старая строка на экране ничего не возвращает', async () => {
  const api = server(user())
  api.edit({ phone: '200' })
  /* The form opened before the table was re-read. */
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
  /* A following read that brings no dispute does not make the form forget about that one. */
  row.value = api.edit({ phone: '300' })
  await nextTick()

  const save = () => form.save((changes, version) => api.patch(changes, version))
  await expect(save()).rejects.toThrow(REFUSED)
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

test('сохранил → закрыл → открыл раньше, чем перечиталась таблица: на экране сохранённое, следующая правка проходит сразу', async () => {
  const api = server(user())
  const isOpen = ref(true)
  const { form } = open(user(), { open: isOpen })
  form.state.name = 'Борис'
  await form.save((changes, version) => api.patch(changes, version))
  isOpen.value = false
  await nextTick()
  isOpen.value = true
  await nextTick()

  expect(form.state.name).toBe('Борис')
  form.state.phone = '300'
  form.reset()
  expect(form.state).toMatchObject({ name: 'Борис', phone: '100' })
  form.state.phone = '300'
  await form.save((changes, version) => api.patch(changes, version))
  expect(api.state.row).toMatchObject({ name: 'Борис', phone: '300' })
})

test('создали, а ответ неполный: введённое остаётся, и следующее сохранение шлёт только новое', async () => {
  const { form } = open(undefined)
  form.state.name = 'Анна'
  form.state.phone = '100'
  await form.save(async () => ({ id: 7, name: 'Анна' }))
  expect(form.state).toMatchObject({ name: 'Анна', phone: '100' })
  expect(form.changes()).toEqual({})

  form.state.phone = '200'
  expect(form.changes()).toEqual({ phone: '200' })
})

describe('поля-экземпляры: дата и время Nuxt UI, файл', () => {
  const visit = (day: number, second: number) => ({ id: 1, day, note: '', updatedAt: at(second) })
  const start = () => {
    const row = shallowRef(visit(23, 1))
    scope = effectScope()
    const form = scope.run(() =>
      useEditForm({
        record: () => row.value,
        fields: (item) => ({
          note: item?.note ?? '',
          on: new CalendarDate(2026, 12, item?.day ?? 1),
          from: new Time(9, item?.day ?? 0),
        }),
      }),
    )!
    return { form, row }
  }

  test('открыли и перечитали то же — не изменено, другой день — изменено', async () => {
    const { form, row } = start()
    expect(form.isChanged.value).toBe(false)

    form.state.note = 'моё'
    row.value = visit(23, 2)
    await nextTick()
    const sent: object[] = []
    await form.save(async (changes) => {
      sent.push(changes)
    })
    expect(sent).toEqual([{ note: 'моё' }])

    form.state.on = new CalendarDate(2026, 12, 24)
    expect(String(form.changes().on)).toBe('2026-12-24')
    expect(Object.keys(form.changes())).toEqual(['on'])
  })

  test('правка коллеги в нетронутой дате доезжает, в набранной — спор', async () => {
    const { form, row } = start()
    row.value = visit(24, 2)
    await nextTick()
    expect(String(form.state.on)).toBe('2026-12-24')

    form.state.on = new CalendarDate(2026, 12, 30)
    row.value = visit(24, 3)
    await nextTick()
    await form.save(async () => {})

    form.state.on = new CalendarDate(2026, 12, 31)
    row.value = visit(25, 4)
    await nextTick()
    await expect(form.save(async () => {})).rejects.toThrow(REFUSED)
  })

  test('файл сравнивается сам с собой: содержимого в нём не видно', () => {
    const file = new File(['a'], 'a.png')
    scope = effectScope()
    const form = scope.run(() => useEditForm({ record: () => ({ id: 1 }), fields: () => ({ file }) }))!
    expect(form.isChanged.value).toBe(false)
    form.state.file = new File(['b'], 'a.png')
    expect(form.isChanged.value).toBe(true)
  })
})

test('у записи в сессии `updatedAt` — Date, а ручка отвечает строкой', async () => {
  const row = shallowRef({ id: 1, name: 'Анна', updatedAt: new Date(at(1)) })
  scope = effectScope()
  const form = scope.run(() =>
    useEditForm({ record: () => row.value, fields: (item) => ({ name: item?.name ?? '' }) }),
  )!
  const versions: unknown[] = []
  const save = async (name: string, second: number): Promise<void> => {
    form.state.name = name
    await form.save(async (_changes, version) => {
      versions.push(version)
      return { name, updatedAt: at(second) }
    })
  }
  await save('Борис', 2)
  await save('Вера', 3)
  expect(versions).toEqual([new Date(at(1)), at(2)])
})

test('у записи нет `updatedAt`: окно, открытое раньше чтения, всё равно показывает сохранённое, а чтение его сменяет', async () => {
  const limits = (first: number) => ({ id: 1, first, second: 5 })
  const row = shallowRef(limits(1))
  const isOpen = ref(true)
  scope = effectScope()
  const form = scope.run(() =>
    useEditForm({ record: () => row.value, fields: (item) => ({ first: item?.first ?? 0 }), open: isOpen }),
  )!
  const reopen = async () => {
    isOpen.value = false
    await nextTick()
    isOpen.value = true
    await nextTick()
  }
  form.state.first = 2
  await form.save(async () => ({ first: 2 }))
  await reopen()
  expect(form.state.first).toBe(2)

  row.value = limits(3)
  await nextTick()
  await reopen()
  expect(form.state.first).toBe(3)
})

test.each([
  ['ответ — запись', (saved: User) => saved],
  ['ответ пустой', () => undefined],
])('окно закрыли и открыли, пока запрос летел: сохранённое не считается стёртым (%s)', async (_name, answer) => {
  const api = server(user())
  const isOpen = ref(true)
  const { form } = open(user(), { open: isOpen })
  form.state.name = 'Борис'
  await form.save(async (changes, version) => {
    const saved = await api.patch(changes, version)
    isOpen.value = false
    await nextTick()
    isOpen.value = true
    await nextTick()
    form.state.phone = '300'
    return answer(saved)
  })

  expect(form.state).toMatchObject({ name: 'Борис', phone: '300' })
  expect(form.changes()).toEqual({ phone: '300' })
})

test('новую запись отправили и открыли окно для следующей: ответ в пустую форму не попадает', async () => {
  const isOpen = ref(true)
  const { form } = open(undefined, { open: isOpen })
  form.state.name = 'Борис'
  await form.save(async () => {
    isOpen.value = false
    await nextTick()
    isOpen.value = true
    await nextTick()
    return user({ name: 'Борис' })
  })
  expect(form.state.name).toBe('')
})

test('отказ пришёл раньше, чем перечиталась запись: второе «Сохранить» проходит, новая правка коллеги — снова отказ', async () => {
  const api = server(user())
  const { form, row } = open(user())
  const save = () => form.save((changes, version) => api.patch(changes, version))
  form.state.name = 'Борис'
  const foreign = api.edit({ name: 'Вера' })
  await expect(save()).rejects.toThrow(STALE)
  /* The cache returned the old row once more, and only then the new one. */
  row.value = user()
  await nextTick()
  row.value = foreign
  await nextTick()
  await save()
  expect(api.state.row.name).toBe('Борис')

  form.state.name = 'Глеб'
  row.value = api.edit({ name: 'Галя' })
  await nextTick()
  await expect(save()).rejects.toThrow(REFUSED)
  expect(api.state.row.name).toBe('Галя')
})

test('ответ из одного `updatedAt` прежнего на экран не возвращает — ни сразу, ни при новом открытии', async () => {
  const isOpen = ref(true)
  const { form } = open(user(), { open: isOpen })
  form.state.name = 'Борис'
  await form.save(async () => ({ updatedAt: at(5) }))
  expect([form.state.name, form.isChanged.value]).toEqual(['Борис', false])
  isOpen.value = false
  await nextTick()
  isOpen.value = true
  await nextTick()
  expect(form.state.name).toBe('Борис')
})

test('сервер принял не всё: полный ответ главнее отправленного', async () => {
  const { form } = open(user())
  form.state.name = 'Борис'
  await form.save(async () => user({ updatedAt: at(5) }))
  expect([form.state.name, form.isChanged.value]).toEqual(['Анна', false])
})

test('правка коллеги влилась, пока запрос летел: она не набранное, и ответ новее её обновляет', async () => {
  const { form, row } = open(user())
  form.state.name = 'Борис'
  await form.save(async () => {
    row.value = user({ phone: '400', updatedAt: at(5) })
    await nextTick()
    return user({ name: 'Борис', phone: '500', updatedAt: at(6) })
  })
  expect(form.state.phone).toBe('500')
  expect(form.changes()).toEqual({})
})

test('вернул прежнее значение, пока запрос летел: это правка', async () => {
  const { form } = open(user())
  form.state.name = 'Борис'
  await form.save(async () => {
    form.state.name = 'Анна'
    return user({ name: 'Борис', updatedAt: at(5) })
  })
  expect(form.changes()).toEqual({ name: 'Анна' })
})

test('ключ записи — не `id`: без настройки ошибка, с ней набранное в чужую запись не переезжает', async () => {
  const project = (projectId: number, name: string) => ({ projectId, name })
  const row = shallowRef(project(1, 'первый'))
  scope = effectScope()
  const options = { record: () => row.value, fields: (item?: { name: string }) => ({ name: item?.name ?? '' }) }
  const form = scope.run(() => useEditForm({ ...options, id: (item) => item.projectId }))!
  form.state.name = 'набрано'
  row.value = project(2, 'второй')
  await nextTick()
  expect(form.state.name).toBe('второй')

  expect(() => effectScope().run(() => useEditForm(options))).toThrow('у записи нет `id`')
})

test('нажали дважды: удача — один запрос, спор — отказ на оба, и чужая правка цела', async () => {
  const api = server(user())
  const { form, row } = open(user())
  const save = () => form.save((changes, version) => api.patch(changes, version))
  form.state.name = 'Борис'
  const [first, second] = await Promise.all([save(), save()])
  expect(second).toEqual(first)
  expect(api.state.bodies).toEqual([{ name: 'Борис' }])

  form.state.name = 'Глеб'
  row.value = api.edit({ name: 'Вера' })
  await nextTick()
  const outcomes = await Promise.allSettled([save(), save()])
  expect(outcomes.map(({ status }) => status)).toEqual(['rejected', 'rejected'])
  expect(api.state.row.name).toBe('Вера')
})

test('спора нет: человек сам поставил то же, что коллега, или коллега вернул прежнее', async () => {
  const api = server(user())
  const { form, row } = open(user())
  form.state.name = 'Вера'
  form.state.phone = '300'
  row.value = api.edit({ name: 'Вера', phone: '200' })
  await nextTick()
  row.value = api.edit({ phone: '100' })
  await nextTick()

  await form.save((changes, version) => api.patch(changes, version))
  expect(api.state.bodies).toEqual([{ phone: '300' }])
})

test('набирал, пока ответ летел, а коллега в это время изменил то же поле: отказ, а не молчаливая замена', async () => {
  const api = server(user())
  const { form, row } = open(user())
  form.state.name = 'Борис'
  await form.save(async (changes, version) => {
    const saved = await api.patch(changes, version)
    form.state.name = 'Глеб'
    row.value = api.edit({ name: 'Вера' })
    await nextTick()
    return saved
  })

  const save = () => form.save((changes, version) => api.patch(changes, version))
  await expect(save()).rejects.toThrow(REFUSED)
  expect(api.state.row.name).toBe('Вера')
  await save()
  expect(api.state.row.name).toBe('Глеб')
})

describe('`refresh`: на отказ сервера форма сверяется сама', () => {
  function start() {
    const api = server(user())
    const isOpen = ref(true)
    const reads: (() => Promise<User | undefined>)[] = []
    const refresh = async () => (await reads.shift()?.()) ?? api.state.row
    const { form } = open(user(), { refresh, open: isOpen })
    return { api, form, isOpen, reads, save: () => form.save((changes, version) => api.patch(changes, version)) }
  }

  test('коллега изменил другое поле — человек ничего не замечает', async () => {
    const { api, form, save } = start()
    api.edit({ phone: '200' })
    form.state.name = 'Борис'
    await save()
    expect(api.state.row).toMatchObject({ name: 'Борис', phone: '200' })
    expect(form.state).toMatchObject({ name: 'Борис', phone: '200' })
  })

  test('то же поле — отказ, второе «Сохранить» проходит', async () => {
    const { api, form, save } = start()
    api.edit({ name: 'Вера' })
    form.state.name = 'Борис'
    await expect(save()).rejects.toThrow(REFUSED)
    expect(form.state.name).toBe('Борис')
    await save()
    expect(api.state.row.name).toBe('Борис')
  })

  test('запись прошла, а ответ потерялся — повтор не спорит с самим собой и второй раз не пишет', async () => {
    const { api, form, save } = start()
    form.state.name = 'Борис'
    const lost = form.save(async (changes, version) => {
      await api.patch(changes, version)
      throw new TypeError('Failed to fetch')
    })
    await expect(lost).rejects.toThrow('Failed to fetch')
    const version = api.state.row.updatedAt

    expect(await save()).toMatchObject({ name: 'Борис' })
    expect([api.state.row.updatedAt, form.isChanged.value]).toEqual([version, false])
  })

  test('кеш отдал свежую запись раньше, чем закончился `refresh`', async () => {
    const api = server(user())
    const { form, row } = open(user(), {
      refresh: async () => {
        row.value = api.state.row
        await nextTick()
        return row.value
      },
    })
    api.edit({ phone: '200' })
    form.state.name = 'Борис'
    await form.save((changes, version) => api.patch(changes, version))
    expect(api.state.row).toMatchObject({ name: 'Борис', phone: '200' })
  })

  test('перечитанная запись не новее — отказ после одной попытки', async () => {
    const { api, form, reads, save } = start()
    api.edit({ phone: '200' })
    form.state.name = 'Борис'
    reads.push(async () => user())
    await expect(save()).rejects.toThrow(STALE)
    expect(api.state.bodies).toHaveLength(1)
  })

  test('перечитать не удалось — отказ, а не зацикливание', async () => {
    const { api, form, reads, save } = start()
    api.edit({ phone: '200' })
    form.state.name = 'Борис'
    reads.push(() => Promise.reject(new TypeError('Failed to fetch')))
    await expect(save()).rejects.toThrow(STALE)
    expect(api.state.bodies).toHaveLength(1)
    await save()
    expect(api.state.row).toMatchObject({ name: 'Борис', phone: '200' })
  })

  test('окно открыли заново, пока запись перечитывалась — о несохранённом человек узнаёт', async () => {
    const { api, form, isOpen, reads, save } = start()
    api.edit({ phone: '200' })
    form.state.name = 'Борис'
    reads.push(async () => {
      isOpen.value = false
      await nextTick()
      isOpen.value = true
      await nextTick()
      return api.state.row
    })
    await expect(save()).rejects.toThrow(STALE)
    expect(api.state.row.name).toBe('Анна')
  })
})

describe('спорное поле: новый вариант видно рядом со своим', () => {
  /* The user typed «Борис», and meanwhile a colleague saved «Вера». */
  const start = async (options: Parameters<typeof open>[1] = {}) => {
    const api = server(user())
    const { form, row } = open(user(), options)
    form.state.name = 'Борис'
    const colleague = async (changes: Partial<User>) => {
      row.value = api.edit(changes)
      await nextTick()
    }
    await colleague({ name: 'Вера', phone: '200' })
    const save = () => form.save((changes, version) => api.patch(changes, version))
    return { api, form, row, colleague, save }
  }
  const OPEN = { name: { theirs: 'Вера', isTaken: false } }

  test('спор — только о набранном; своё остаётся в поле', async () => {
    const { form } = await start()
    expect(form.disputes.value).toEqual(OPEN)
    expect(form.state).toMatchObject({ name: 'Борис', phone: '200' })
  })

  test('взял новый — сохранять нечего; вернул свой — сохраняется без отказа: новый он видел', async () => {
    const { api, form, save } = await start()
    form.take('name')
    expect(form.state.name).toBe('Вера')
    expect(form.disputes.value).toEqual({ name: { theirs: 'Вера', isTaken: true } })
    expect(form.changes()).toEqual({})

    form.restore('name')
    expect(form.state.name).toBe('Борис')
    expect(form.disputes.value).toEqual(OPEN)
    await save()
    expect(api.state.row.name).toBe('Борис')
    /* And it does not come back when the user keeps editing. */
    form.state.name = 'Борис Лис'
    expect(form.disputes.value).toEqual({})
  })

  test('взял новый и поправил его: уходит поправленное, свой ещё можно вернуть', async () => {
    const { api, form, save } = await start()
    form.take('name')
    form.take('name')
    form.state.name = 'Вера Лис'
    expect(form.disputes.value.name?.isTaken).toBe(true)
    form.restore('name')
    expect(form.state.name).toBe('Борис')

    form.take('name')
    form.state.name = 'Вера Лис'
    await save()
    expect(api.state.bodies).toEqual([{ name: 'Вера Лис' }])
  })

  test('отказ и перечитывание спор не снимают; второе «Сохранить» — своё', async () => {
    const { api, form, row, save } = await start()
    await expect(save()).rejects.toThrow(REFUSED)
    row.value = { ...api.state.row }
    await nextTick()
    expect(form.disputes.value).toEqual(OPEN)
    await save()
    expect(api.state.row.name).toBe('Борис')
  })

  test('коллега изменил ещё раз: показан последний вариант, о нём снова отказ', async () => {
    const { form, colleague, save } = await start()
    await expect(save()).rejects.toThrow(REFUSED)
    await colleague({ name: 'Галя' })
    expect(form.disputes.value).toEqual({ name: { theirs: 'Галя', isTaken: false } })
    await expect(save()).rejects.toThrow(REFUSED)

    form.take('name')
    await colleague({ name: 'Дина' })
    expect(form.state.name).toBe('Дина')
    form.restore('name')
    expect(form.state.name).toBe('Борис')
  })

  test.each([
    ['до отказа', false],
    ['после отказа', true],
  ])('коллега вернул прежнее %s: спора нет, сохраняется сразу', async (_name, isRefused) => {
    const { api, form, colleague, save } = await start()
    if (isRefused) await expect(save()).rejects.toThrow(REFUSED)
    await colleague({ name: 'Анна' })
    expect(form.disputes.value).toEqual({})
    await save()
    expect(api.state.row.name).toBe('Борис')
  })

  test('взятый вариант коллега вернул к прежнему: свой не пропал', async () => {
    const { form, colleague } = await start()
    form.take('name')
    await colleague({ name: 'Анна' })
    expect(form.state.name).toBe('Анна')
    form.restore('name')
    expect(form.state.name).toBe('Борис')
  })

  test('набрал то же, что у коллеги, — выбирать не из чего', async () => {
    const { form } = await start()
    form.state.name = 'Вера'
    expect(form.disputes.value).toEqual({})
    form.state.name = 'Вер'
    expect(form.disputes.value).toEqual(OPEN)
  })

  test('409 пришёл раньше записи: вариант виден, как только она перечиталась', async () => {
    const api = server(user())
    const { form, row } = open(user())
    form.state.name = 'Борис'
    const foreign = api.edit({ name: 'Вера' })
    await expect(form.save((changes, version) => api.patch(changes, version))).rejects.toThrow(STALE)
    expect(form.disputes.value).toEqual({})
    row.value = foreign
    await nextTick()
    expect(form.disputes.value).toEqual(OPEN)
  })

  test('набирал, пока летел ответ, а коллега изменил то же поле', async () => {
    const api = server(user())
    const { form, row } = open(user())
    form.state.name = 'Борис'
    await form.save(async (changes, version) => {
      const answer = await api.patch(changes, version)
      form.state.name = 'Борис Лис'
      row.value = api.edit({ name: 'Вера' })
      await nextTick()
      return answer
    })
    expect(form.state.name).toBe('Борис Лис')
    expect(form.disputes.value).toEqual(OPEN)
  })

  test('список: взятый правится на месте и не портит запись, свой возвращается целым', async () => {
    const { form, row, colleague } = await start()
    form.state.tags.push('мой')
    await colleague({ tags: ['чужой'] })
    form.take('tags')
    form.state.tags.push('ещё')
    expect(row.value!.tags).toEqual(['чужой'])
    expect(form.disputes.value.tags).toEqual({ theirs: ['чужой'], isTaken: true })
    form.restore('tags')
    expect(form.state.tags).toEqual(['a', 'мой'])
  })

  test('сброс и другая запись спор забывают', async () => {
    const { form, row } = await start()
    form.reset()
    expect(form.disputes.value).toEqual({})
    expect(form.state.name).toBe('Вера')
    form.state.name = 'Борис'
    expect(form.disputes.value).toEqual({})

    const other = await start()
    other.row.value = user({ id: 2 })
    await nextTick()
    expect(other.form.disputes.value).toEqual({})
    expect(row.value!.id).toBe(1)
  })

  test('отказ называет место, только если новый вариант там показывают, и прокручивает к первому', async () => {
    const { form, colleague, save } = await start()
    const revealed: string[] = []
    const show = (key: 'name' | 'phone' | 'tags') => form.showsDispute(key, () => revealed.push(key))
    show('phone')
    await expect(save()).rejects.toThrow('откройте форму заново')

    const hide = show('name')
    show('tags')
    form.state.tags = ['мой']
    await colleague({ name: 'Галя', tags: ['чужой'] })
    await expect(save()).rejects.toThrow('показан под полем')
    expect(revealed).toEqual(['name'])

    hide()
    await colleague({ name: 'Дина' })
    await expect(save()).rejects.toThrow('откройте форму заново')
  })

  test('взял чужое, дописал, а коллега сменил ещё раз: это новый спор, и последний вариант виден', async () => {
    const { form, colleague, save } = await start()
    form.take('name')
    form.state.name = 'Вера Лис'
    await colleague({ name: 'Галя' })
    expect(form.state.name).toBe('Вера Лис')
    expect(form.disputes.value).toEqual({ name: { theirs: 'Галя', isTaken: false } })
    await expect(save()).rejects.toThrow(REFUSED)
  })

  test('взял чужое, коллега вернул прежнее, вернул своё: выбирать не из чего', async () => {
    const { form, colleague } = await start()
    form.take('name')
    await colleague({ name: 'Анна' })
    form.restore('name')
    expect(form.state.name).toBe('Борис')
    form.state.name = 'Борис Лис'
    expect(form.disputes.value).toEqual({})
  })

  test('прокрутка и слова — о споре, который ещё не решён: не о взятом и не о совпавшем', async () => {
    const { form, colleague, save } = await start()
    const revealed: string[] = []
    for (const key of ['name', 'phone'] as const) form.showsDispute(key, () => revealed.push(key))
    form.take('name')
    form.state.phone = '900'
    /* Matches what the user typed; there is no row under this field. */
    form.state.tags = ['оба']
    await colleague({ phone: '901', tags: ['оба'] })
    await expect(save()).rejects.toThrow('показан под полем')
    expect(revealed).toEqual(['phone'])
  })
})
