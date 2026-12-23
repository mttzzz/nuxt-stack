/* ФОРМА ПРАВКИ ЗАПИСИ, которая не возвращает старое поверх нового. Запись меняется и под открытой формой: её правит коллега, перечитывает
   кеш, а сама форма открывается раньше, чем доехал ответ на прошлое сохранение. Поэтому уходит только изменённое человеком, а новые
   данные сливаются с набранным. */

import { computed, type ComputedRef, reactive, type Ref, shallowRef, watch } from 'vue'

import { describeFailure } from '../errors/index.ts'

type Version = Date | string | null | undefined

/* Сервер зовёт обновить данные, а форма их уже обновила: человеку осталось решить, чей вариант оставить. */
const DISPUTED_SHOWN =
  'Пока вы правили, кто-то изменил те же поля. Новый вариант показан под полем: возьмите его или сохраните ещё раз, чтобы оставить свой.'
/* То же, когда показать новый вариант проекту негде: под полем нет `forms/dispute.vue`. */
const DISPUTED =
  'Пока вы правили, кто-то изменил те же поля. Сохраните ещё раз, чтобы оставить свой вариант, или откройте форму заново, чтобы увидеть новый.'

/** Ответ ручки — запись или её часть. `updatedAt` приходит строкой, даже если в самой записи (сессия Better Auth) он `Date`. */
export type SavedAnswer<Row> = (Partial<Omit<Row, 'updatedAt'>> & { updatedAt?: Version }) | void

/** Тело PATCH: поле, которое очистили до `undefined`, уходит как `null` — из JSON оно пропало бы, и правка потерялась бы молча. */
export type Changes<Fields> = {
  [Key in keyof Fields]?: undefined extends Fields[Key] ? Exclude<Fields[Key], undefined> | null : Fields[Key]
}

export interface EditFormOptions<Row extends object, Fields extends object> {
  /** Запись, которую правят: из кеша запроса или из свежего списка по `id`, а не снимок по щелчку. `undefined` — ещё не загрузилась. */
  record: () => Row | null | undefined
  /** Поля формы по записи; без записи — пустая форма. */
  fields: (record: Row | undefined) => Fields
  /** Ключ записи, если он не `id`: по нему видно, что запись сменилась. У единственной записи (настройки) — любое постоянное значение. */
  id?: (record: Row) => unknown
  /**
   * Перечитать запись: `async () => (await refetch()).data`. Нужна ручке, которая сверяет `updatedAt`. На отказ форма сама сверится со свежей
   * записью: чужая правка другого поля и своя, чей ответ потерялся, человека не касаются.
   */
  refresh?: () => Promise<Row | null | undefined>
  /** Окно: при каждом открытии форма заполняется заново. */
  open?: Ref<boolean>
}

/** Поле, которое изменили и человек, и кто-то другой. Показывает его `forms/dispute.vue`. */
export interface FieldDispute<Value> {
  /** Чужое значение: то, что сейчас знает сервер. */
  theirs: Value
  /** Чужое значение подставлено в поле, своё можно вернуть. */
  isTaken: boolean
}

export interface EditForm<Row extends object, Fields extends object> {
  /** Спорные поля. Спор держится до сохранения, `reset` или пока значения не сойдутся. */
  disputes: ComputedRef<{ readonly [Key in keyof Fields]?: FieldDispute<Fields[Key]> }>
  /** Подставить в спорное поле чужое значение. */
  take: (key: keyof Fields) => void
  /** Вернуть в него своё. */
  restore: (key: keyof Fields) => void
  /** Новый вариант этого поля человеку показывают; `reveal` — прокрутить к нему при отказе. Возвращает отписку. */
  showsDispute: (key: keyof Fields, reveal: () => void) => () => void
  /** Поля для `v-model`. */
  state: Fields
  /** Человек что-то изменил. */
  isChanged: ComputedRef<boolean>
  /** Только изменённое человеком; пустой объект — сохранять нечего. */
  changes: () => Changes<Fields>
  /**
   * Отправляет изменённое: `send` получает его и `updatedAt`, с которым запись видел человек. Вернёт ответ ручки, запись или её часть, —
   * форма продолжит с него: без свежего `updatedAt` следующее сохранение получило бы ложный отказ. Набранное, пока запрос летел, остаётся;
   * второе сохранение ждёт первого. Коллега изменил то же поле — отказ `STALE_RECORD`, а следующее «Сохранить» — уже решение человека.
   */
  save: <Answer extends SavedAnswer<Row>>(
    send: (changes: Changes<Fields>, updatedAt: Version) => Promise<Answer>,
  ) => Promise<Answer>
  /** Забывает набранное. */
  reset: () => void
}

const disputeError = (isShown: boolean, cause?: unknown): Error =>
  Object.assign(new Error(isShown ? DISPUTED_SHOWN : DISPUTED, { cause }), {
    statusCode: 409,
    data: { code: 'STALE_RECORD' },
  })

const isPlain = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/* Списки, объекты и даты — по содержимому, даты Nuxt UI (`CalendarDate`, `Time`) — по полям, а файл, чьего содержимого не видно, — тем же
   объектом. `null` и `undefined` — одно «пусто»: очищенный селект даёт второе, а база хранит первое. */
function isSame(left: unknown, right: unknown): boolean {
  if (Object.is(left ?? null, right ?? null)) return true
  if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime()
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => isSame(item, right[index]))
  }
  if (!isObject(left) || !isObject(right)) return false
  const keys = Object.keys({ ...left, ...right })
  if (!(isPlain(left) && isPlain(right)) && (left.constructor !== right.constructor || keys.length === 0)) return false
  return keys.every((key) => isSame(left[key], right[key]))
}

/* Копия значения поля: `v-model` правит вложенные списки на месте и испортил бы запись в кеше. Не `structuredClone`: тот не берёт
   прокси, а данные vue-query — прокси. */
function clone<T>(value: T): T
function clone(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item: unknown) => clone(item))
  if (!isPlain(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]))
}

function versionOf(row: object | undefined): Version {
  const version: unknown = row === undefined ? undefined : Reflect.get(row, 'updatedAt')
  return version instanceof Date || typeof version === 'string' ? version : undefined
}

/* Без ключа не видно, что запись сменилась, и набранное переехало бы в чужую. */
function defaultId(row: object): unknown {
  const id: unknown = Reflect.get(row, 'id')
  if (id === undefined)
    throw new Error('[nuxt-stack] useEditForm: у записи нет `id` — назовите её ключ настройкой `id`')
  return id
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
  id = defaultId,
  refresh,
  open,
}: EditFormOptions<Row, Fields>): EditForm<Row, Fields> {
  const read = (row: Row | undefined): Fields => clone(fields(row))
  const idOf = (row: Row | undefined): unknown => (row === undefined ? undefined : id(row))
  const keysOf = (value: Fields): (keyof Fields)[] =>
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Object.keys` забывает имена полей */
    Object.keys(value) as (keyof Fields)[]

  interface Dispute {
    seen: Fields[keyof Fields]
    mine?: { value: Fields[keyof Fields] }
  }

  let row = record() ?? undefined
  idOf(row)
  /* Поля, какими их знает сервер: набранное — это отличие от них. */
  const saved = shallowRef(read(row))
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `reactive` разворачивает ref, а в полях формы их нет */
  const state = reactive(clone(saved.value)) as Fields
  /* Что лежало в полях при отправке или что форма положила туда позже сама. Отличие от этого человек набрал, пока запрос летел. */
  let shown = clone(saved.value)

  /* Значение сервера, которое человек видел у поля. Набранное поле его держит, и разница с `saved` — чужая правка, о которой он не знает:
     молча её не затираем. */
  let known = saved.value
  /* О чужой правке сервер сказал раньше, чем она приехала: следующее чтение принесёт её уже известной. */
  let isWarned = false
  /* Спорные поля. `seen` — что человек видел до спора: вернулось оно, и спорить не о чем. `mine` — что вернуть, если подставлено чужое. */
  const disputed = shallowRef<ReadonlyMap<keyof Fields, Dispute>>(new Map())
  const shownDisputes = new Map<keyof Fields, () => void>()
  let fillings = 0
  let outdated: Row | null | undefined
  let refusals = 0
  let refusal: unknown

  function put(key: keyof Fields, value: Fields[keyof Fields]): void {
    if (!isSame(state[key], value)) state[key] = clone(value)
    shown[key] = clone(value)
  }

  /* Набранное забыто, в полях — то, что знает сервер. */
  function settle(): void {
    for (const key of keysOf(saved.value)) put(key, saved.value[key])
    known = saved.value
    isWarned = false
    disputed.value = new Map()
    fillings += 1
  }

  function fill(next: Row | undefined): void {
    row = next
    saved.value = read(next)
    settle()
  }

  const isBehind = (next: Row): boolean => idOf(next) === idOf(row) && isOlder(versionOf(next), versionOf(row))

  /* Кеш ещё не перечитан, а форма уже знает запись новее — из ответа на прошлое сохранение. Без `updatedAt` это видно по самому кешу: он
     отдаёт тот же объект, что и в момент ответа. */
  function refill(next: Row | undefined): void {
    if (next !== undefined && (next === outdated || isBehind(next))) settle()
    else fill(next)
  }

  function adopt(next: Fields, isTyped: (key: keyof Fields) => boolean): void {
    for (const key of keysOf(next)) if (!isTyped(key)) put(key, next[key])
    saved.value = next
  }

  const isChangedField = (key: keyof Fields): boolean => !isSame(state[key], saved.value[key])

  const isBackTo = (key: keyof Fields, value: unknown): boolean => {
    const dispute = disputed.value.get(key)
    return dispute !== undefined && isSame(dispute.seen, value)
  }

  function noteDisputes(next: Fields): void {
    const found = new Map(disputed.value)
    for (const key of keysOf(next)) {
      const dispute = found.get(key)
      const isTheirs = isChangedField(key) && !isSame(known[key], next[key])
      /* Взял чужое, дописал, а его сменили ещё раз: это новый спор, прежний выбор к нему не относится. */
      if (isTheirs && (dispute === undefined || dispute.mine !== undefined)) found.set(key, { seen: known[key] })
      else if (dispute !== undefined && dispute.mine === undefined && isBackTo(key, next[key])) found.delete(key)
    }
    disputed.value = found
  }

  /* Человек выбирал между своим и чужим: чужое он видел. */
  function choose(key: keyof Fields, value: Fields[keyof Fields], dispute: Dispute): void {
    state[key] = value
    known = { ...known, [key]: saved.value[key] }
    disputed.value = new Map(disputed.value).set(key, dispute)
  }

  function merge(next: Row): void {
    if (idOf(next) !== idOf(row)) {
      fill(next)
      return
    }
    /* Чтение, начатое до сохранения, приходит после него. */
    if (isBehind(next)) return
    const after = read(next)
    const typed = new Set(keysOf(after).filter(isChangedField))
    const isKept = (key: keyof Fields): boolean => typed.has(key) && !isWarned && !isBackTo(key, after[key])
    const seen = Object.fromEntries(
      keysOf(after).map((key) => [key, isKept(key) ? known[key] : after[key]]),
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- собрано по именам полей */
    ) as Fields
    noteDisputes(after)
    known = seen
    if (isOlder(versionOf(row), versionOf(next))) isWarned = false
    adopt(after, (key) => typed.has(key))
    row = next
  }

  /* Пропавшую запись не берём: её удалил коллега или перечитывают, а набранное нужно человеку. */
  watch(record, (next) => {
    if (next) merge(next)
  })
  if (open !== undefined) {
    watch(open, (isOpen) => {
      if (isOpen) refill(record() ?? undefined)
    })
  }

  function changes(): Changes<Fields> {
    const changed = keysOf(saved.value).filter(isChangedField)
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- собрано по именам полей */
    return Object.fromEntries(changed.map((key) => [key, clone(state[key]) ?? null])) as Changes<Fields>
  }

  /* Чужое значение, о котором человеку ещё не сказали. */
  const isUnseen = (key: keyof Fields): boolean => isChangedField(key) && !isSame(known[key], saved.value[key])
  const isDisputed = (): boolean => keysOf(saved.value).some(isUnseen)
  const isShown = (): boolean => keysOf(saved.value).every((key) => !isUnseen(key) || shownDisputes.has(key))

  /* Человеку сказали: следующее «Сохранить» — его решение. */
  function refuse(error: unknown): never {
    const first = [...shownDisputes].find(([key]) => isUnseen(key))
    known = saved.value
    first?.[1]()
    refusals += 1
    refusal = error
    throw error
  }

  async function submit<Answer extends SavedAnswer<Row>>(
    send: (changes: Changes<Fields>, updatedAt: Version) => Promise<Answer>,
  ): Promise<Answer> {
    const [target, before, filling] = [row, saved.value, fillings]
    const sent = clone(state)
    shown = clone(state)
    const answer = await send(changes(), versionOf(row))
    /* Пока запрос летел, форму открыли для другой записи или для новой. */
    if (idOf(row) !== idOf(target) || (target === undefined && filling !== fillings)) return answer
    const next: Row | undefined = answer ? Object.assign({}, row, answer) : undefined
    const wasSent = (key: keyof Fields): boolean => !isSame(sent[key], before[key])
    /* Ответ бывает неполным, хоть из одного `updatedAt`: поле, о котором он молчит, — такое, каким его отправили. */
    const isWhole = answer && row !== undefined && Object.keys(row).every((key) => Object.hasOwn(answer, key))
    const answered = next === undefined ? { ...saved.value } : read(next)
    if (!isWhole) {
      for (const key of keysOf(sent)) {
        if (wasSent(key) && isSame(answered[key], before[key])) answered[key] = sent[key]
      }
    }
    /* Правка коллеги после нашей доехала раньше ответа: форма уже знает запись свежее. */
    const isLate = next !== undefined && isBehind(next)
    const base = isLate ? saved.value : answered
    const typed = new Set(keysOf(base).filter((key) => !isSame(state[key], shown[key])))
    known = Object.fromEntries(
      keysOf(base).map((key) => [key, !typed.has(key) ? base[key] : wasSent(key) ? answered[key] : known[key]]),
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- собрано по именам полей */
    ) as Fields
    isWarned = false
    if (next !== undefined && !isLate) row = next
    outdated = record()
    adopt(base, (key) => typed.has(key))
    disputed.value = new Map()
    noteDisputes(base)
    return answer
  }

  /* Сверка на сервере идёт по всей записи, а спор — только о набранном. */
  async function submitOver<Answer extends SavedAnswer<Row>>(
    send: (changes: Changes<Fields>, updatedAt: Version) => Promise<Answer>,
  ): Promise<Answer> {
    if (isDisputed()) refuse(disputeError(isShown()))
    const [target, filling, version] = [row, fillings, versionOf(row)]
    try {
      return await submit(send)
    } catch (error) {
      if (describeFailure(error).code !== 'STALE_RECORD') throw error
      const fresh = await refresh?.().catch(() => undefined)
      /* Форму успели открыть заново: повторять уже нечего, а о несохранённом человек обязан узнать. */
      if (idOf(row) !== idOf(target) || filling !== fillings) throw error
      if (fresh) merge(fresh)
      /* Свежая запись могла прийти и сама: кеш отдаёт её форме раньше, чем закончится `refresh`. */
      if (!isOlder(version, versionOf(row))) {
        isWarned = true
        return refuse(error)
      }
      if (isDisputed()) refuse(disputeError(isShown(), error))
      /* Сохранилось с первого раза, а ответ потерялся. */
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- запись — тот же ответ, только прочитанный */
      if (Object.keys(changes()).length === 0) return row as unknown as Answer
      return submit(send)
    }
  }

  let last: Promise<unknown> = Promise.resolve()
  let running: Promise<unknown> | undefined
  return {
    state,
    isChanged: computed(() => keysOf(saved.value).some(isChangedField)),
    changes,
    save<Answer extends SavedAnswer<Row>>(
      send: (changes: Changes<Fields>, updatedAt: Version) => Promise<Answer>,
    ): Promise<Answer> {
      const refusalsSeen = refusals
      const previous = running
      const attempt = last.then(async () => {
        /* Нажали дважды: отказа на первое человек ещё не видел, а после удачи отправлять уже нечего. */
        if (refusals !== refusalsSeen) throw refusal
        if (previous !== undefined && Object.keys(changes()).length === 0) {
          /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- та же запись, та же ручка */
          return (await previous) as Answer
        }
        return submitOver(send)
      })
      running = attempt
      const finish = (): void => {
        if (running === attempt) running = undefined
      }
      last = attempt.then(finish, finish)
      return attempt
    },
    disputes: computed(
      () =>
        Object.fromEntries(
          [...disputed.value]
            /* Набрал сам то же, что у коллеги, — выбирать не из чего. */
            .filter(([key, { mine }]) => mine !== undefined || isChangedField(key))
            .map(([key, { mine }]) => [key, { theirs: saved.value[key], isTaken: mine !== undefined }]),
          /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- собрано по именам полей */
        ) as { [Key in keyof Fields]?: FieldDispute<Fields[Key]> },
    ),
    take(key) {
      const dispute = disputed.value.get(key)
      if (dispute === undefined || dispute.mine !== undefined) return
      choose(key, clone(saved.value[key]), { ...dispute, mine: { value: state[key] } })
    },
    restore(key) {
      const dispute = disputed.value.get(key)
      if (dispute?.mine === undefined) return
      choose(key, dispute.mine.value, { seen: dispute.seen })
      /* Пока стояло чужое, коллега вернул прежнее: спорить не о чем. */
      noteDisputes(saved.value)
    },
    showsDispute(key, reveal) {
      shownDisputes.set(key, reveal)
      return () => {
        if (shownDisputes.get(key) === reveal) shownDisputes.delete(key)
      }
    },
    reset() {
      const next = record()
      if (next) refill(next)
      else settle()
    },
  }
}
