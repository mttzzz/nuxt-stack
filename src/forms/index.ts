/* ФОРМА ПРАВКИ ЗАПИСИ, которая не возвращает старое поверх нового. Запись меняется и под открытой формой: её правит коллега, перечитывает
   кеш, а сама форма открывается раньше, чем доехал ответ на прошлое сохранение. Поэтому уходит только изменённое человеком, а новые
   данные сливаются с набранным. */

import { computed, type ComputedRef, reactive, type Ref, shallowRef, watch } from 'vue'

import { describeFailure } from '../errors/index.ts'

type Version = Date | string | null | undefined

/** Тело PATCH: поле, которое очистили до `undefined`, уходит как `null` — из JSON оно пропало бы, и правка потерялась бы молча. */
export type Changes<Fields> = {
  [Key in keyof Fields]?: undefined extends Fields[Key] ? Exclude<Fields[Key], undefined> | null : Fields[Key]
}

export interface EditFormOptions<Row extends object, Fields extends object> {
  /** Запись, которую правят: из кеша запроса или из свежего списка по `id`, а не снимок по щелчку. `undefined` — ещё не загрузилась. */
  record: () => Row | null | undefined
  /** Поля формы по записи; без записи — пустая форма. */
  fields: (record: Row | undefined) => Fields
  /** Окно: при каждом открытии форма заполняется заново. */
  open?: Ref<boolean>
}

export interface EditForm<Row extends object, Fields extends object> {
  /** Поля для `v-model`. */
  state: Fields
  /** Человек что-то изменил. */
  isChanged: ComputedRef<boolean>
  /** Только изменённое человеком; пустой объект — сохранять нечего. */
  changes: () => Changes<Fields>
  /**
   * Отправляет изменённое: `send` получает его и `updatedAt`, с которым запись видел человек. Вернёт ответ ручки, запись или её часть, —
   * форма продолжит с него: без свежего `updatedAt` следующее сохранение получило бы ложный отказ. Набранное, пока запрос летел, остаётся;
   * второе сохранение ждёт первого.
   */
  save: <Answer extends Partial<Row> | void>(
    send: (changes: Changes<Fields>, updatedAt: Version) => Promise<Answer>,
  ) => Promise<Answer>
  /** Забывает набранное. */
  reset: () => void
}

const isPlain = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/* Списки, объекты и даты — по содержимому, прочее (файлы) — тем же объектом. `null` и `undefined` — одно «пусто»: очищенный селект даёт
   второе, а база хранит первое. */
function isSame(left: unknown, right: unknown): boolean {
  if (Object.is(left ?? null, right ?? null)) return true
  if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime()
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => isSame(item, right[index]))
  }
  if (!isPlain(left) || !isPlain(right)) return false
  return Object.keys({ ...left, ...right }).every((key) => isSame(left[key], right[key]))
}

/* Копия значения поля: `v-model` правит вложенные списки на месте и испортил бы запись в кеше. Не `structuredClone`: тот не берёт
   прокси, а данные vue-query — прокси. */
function clone<T>(value: T): T
function clone(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item: unknown) => clone(item))
  if (!isPlain(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]))
}

const idOf = (row: object | undefined): unknown => (row === undefined ? undefined : Reflect.get(row, 'id'))

function versionOf(row: object | undefined): Version {
  const version: unknown = row === undefined ? undefined : Reflect.get(row, 'updatedAt')
  return version instanceof Date || typeof version === 'string' ? version : undefined
}

const isOlder = (left: Version, right: Version): boolean =>
  Boolean(left && right) && new Date(left!).getTime() < new Date(right!).getTime()

/**
 * Форма правки:
 *
 *     const form = useEditForm({
 *       record: () => user.value,
 *       fields: (user) => ({ name: user?.name ?? '', phone: user?.phone ?? null }),
 *     })
 *     await form.save((changes, updatedAt) =>
 *       $fetch(`/api/users/${id}`, { method: 'PATCH', body: { ...changes, updatedAt } }),
 *     )
 */
export function useEditForm<Row extends object, Fields extends object>({
  record,
  fields,
  open,
}: EditFormOptions<Row, Fields>): EditForm<Row, Fields> {
  const read = (row: Row | undefined): Fields => clone(fields(row))
  const keysOf = (value: Fields): (keyof Fields)[] =>
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Object.keys` забывает имена полей */
    Object.keys(value) as (keyof Fields)[]

  let row = record() ?? undefined
  /* Поля, какими их знает сервер: набранное — это отличие от них. */
  const saved = shallowRef(read(row))
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `reactive` разворачивает ref, а в полях формы их нет */
  const state = reactive(clone(saved.value)) as Fields

  /* С чем запись видел человек. Отстаёт от записи, когда коллега изменил то же поле, что и он: тогда сервер обязан отказать, иначе чужая
     правка пропала бы молча. */
  let seen = versionOf(row)
  let hasClash = false

  function fill(next: Row | undefined): void {
    row = next
    saved.value = read(next)
    Object.assign(state, clone(saved.value))
    seen = versionOf(next)
    hasClash = false
  }

  /* `typedOver` — поля, которые человек правил: их не трогаем. */
  function adopt(next: Fields, isTyped: (key: keyof Fields) => boolean): void {
    for (const key of keysOf(next)) if (!isTyped(key) && !isSame(state[key], next[key])) state[key] = clone(next[key])
    saved.value = next
  }

  function merge(next: Row): void {
    if (idOf(next) !== idOf(row)) {
      fill(next)
      return
    }
    /* Чтение, начатое до сохранения, приходит после него. */
    if (isOlder(versionOf(next), versionOf(row))) return
    const before = saved.value
    const after = read(next)
    const isTyped = (key: keyof Fields): boolean => !isSame(state[key], before[key])
    hasClash ||= keysOf(after).some(
      (key) => isTyped(key) && !isSame(after[key], before[key]) && !isSame(after[key], state[key]),
    )
    adopt(after, isTyped)
    row = next
    if (!hasClash) seen = versionOf(next)
  }

  /* Пропавшую запись не берём: её удалил коллега или перечитывают, а набранное нужно человеку. */
  watch(record, (next) => {
    if (next) merge(next)
  })
  if (open !== undefined) {
    watch(open, (isOpen) => {
      if (isOpen) fill(record() ?? undefined)
    })
  }

  function changes(): Changes<Fields> {
    const changed = keysOf(saved.value).filter((key) => !isSame(state[key], saved.value[key]))
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- собрано по именам полей */
    return Object.fromEntries(changed.map((key) => [key, clone(state[key]) ?? null])) as Changes<Fields>
  }

  async function submit<Answer extends Partial<Row> | void>(
    send: (changes: Changes<Fields>, updatedAt: Version) => Promise<Answer>,
  ): Promise<Answer> {
    const target = row
    const sent = clone(state)
    let answer: Answer
    try {
      answer = await send(changes(), seen)
    } catch (error) {
      /* О чужой правке человек узнал: следующее «Сохранить» — уже его решение. */
      if (describeFailure(error).code === 'STALE_RECORD') {
        hasClash = false
        seen = versionOf(row)
      }
      throw error
    }
    /* Пока запрос летел, форму открыли для другой записи. */
    if (idOf(row) !== idOf(target)) return answer
    /* Часть записи дополняет ту, что форма уже знает. */
    const next: Row | undefined = answer ? Object.assign({}, row, answer) : undefined
    /* Правка коллеги после нашей могла доехать раньше ответа: тогда основа уже свежее его. */
    const isLate = next !== undefined && isOlder(versionOf(next), versionOf(row))
    const base = isLate ? saved.value : next === undefined ? sent : read(next)
    adopt(base, (key) => !isSame(state[key], sent[key]))
    if (next !== undefined && !isLate) row = next
    hasClash = false
    seen = versionOf(row)
    return answer
  }

  let last: Promise<unknown> = Promise.resolve()
  return {
    state,
    isChanged: computed(() => keysOf(saved.value).some((key) => !isSame(state[key], saved.value[key]))),
    changes,
    save(send) {
      const attempt = last.then(() => submit(send))
      last = attempt.catch(() => undefined)
      return attempt
    },
    reset() {
      fill(record() ?? row)
    },
  }
}
