/* RECORD EDIT FORM that does not write old values back over new ones. The record changes even while the form is open: a colleague edits it,
   the cache refetches it, and the form itself opens before the response to the previous save has arrived. So only what the user changed is
   sent, and new data is merged with what has been typed. */

import { computed, type ComputedRef, nextTick, reactive, type Ref, shallowRef, watch } from 'vue'

import { describeFailure } from '../errors/index.ts'
import { type EditedRecord, keepEdits } from '../keep/edits.ts'
import type { KeepFields, KeptWork } from '../keep/types.ts'
import { say } from '../words/forms/index.ts'
import { say as sayKept } from '../words/keep/index.ts'
import { clone, isSame } from './values.ts'

type Version = Date | string | null | undefined

/**
 * The endpoint returns the record or part of it. `updatedAt` arrives as a string, even if in the record
 * itself (a Better Auth session) it is a `Date`.
 */
export type SavedAnswer<Row> = (Partial<Omit<Row, 'updatedAt'>> & { updatedAt?: Version }) | void

/** PATCH body: a field cleared to `undefined` is sent as `null` — it would vanish from JSON, and the edit would be silently lost. */
export type Changes<Fields> = {
  [Key in keyof Fields]?: undefined extends Fields[Key] ? Exclude<Fields[Key], undefined> | null : Fields[Key]
}

export interface EditFormOptions<Row extends object, Fields extends object> {
  /**
   * The record being edited: from the query cache or from a fresh list by `id`, not a snapshot taken on click.
   * `undefined` — not loaded yet.
   */
  record: () => Row | null | undefined
  /** Form fields built from the record; without a record — an empty form. */
  fields: (record: Row | undefined) => Fields
  /** The record key, if it is not `id`: it shows that the record has changed. For a single record (settings) — any constant value. */
  id?: (record: Row) => unknown
  /**
   * Refetch the record: `async () => (await refetch()).data`. Needed for an endpoint that checks `updatedAt`.
   * On rejection the form itself checks against the fresh record: someone else's edit of another field,
   * and the user's own edit whose response was lost, do not affect the user.
   */
  refresh?: () => Promise<Row | null | undefined>
  /** Modal: the form is filled anew every time it opens. */
  open?: Ref<boolean>
  /**
   * What a reload of the page brings back. By itself every field the person has changed, but for passwords, files and what is called a secret;
   * `false`: nothing. See docs/forms.md.
   */
  keep?: false | KeepFields<keyof Fields & string>
}

/** A field changed both by the user and by someone else. `forms/dispute.vue` shows it. */
export interface FieldDispute<Value> {
  /** The other side's value: what the server knows now. */
  theirs: Value
  /** The other side's value has been put into the field; the user's own can be restored. */
  isTaken: boolean
}

export interface EditForm<Row extends object, Fields extends object> {
  /** Disputed fields. A dispute lasts until a save, `reset`, or until the values converge. */
  disputes: ComputedRef<{ readonly [Key in keyof Fields]?: FieldDispute<Fields[Key]> }>
  /** Put the other side's value into a disputed field. */
  take: (key: keyof Fields) => void
  /** Restore the user's own value in it. */
  restore: (key: keyof Fields) => void
  /** This field's new variant is shown to the user; `reveal` scrolls to it on rejection. Returns an unsubscribe function. */
  showsDispute: (key: keyof Fields, reveal: () => void) => () => void
  /** Fields for `v-model`. */
  state: Fields
  /** The user has changed something. */
  isChanged: ComputedRef<boolean>
  /** Only what the user changed; an empty object means there is nothing to save. */
  changes: () => Changes<Fields>
  /**
   * Sends the changes: `send` gets them and the `updatedAt` with which the user saw the record.
   * It returns the endpoint's response, the record or part of it, and the form continues from that:
   * without a fresh `updatedAt` the next save would be falsely rejected.
   * Input typed while the request was in flight stays; a second save waits for the first.
   * If a colleague changed the same field, it is a `STALE_RECORD` rejection, and the next «Сохранить»
   * is the user's decision.
   */
  save: <Answer extends SavedAnswer<Row>>(
    send: (changes: Changes<Fields>, updatedAt: Version) => Promise<Answer>,
  ) => Promise<Answer>
  /** Discards the typed input. */
  reset: () => void
  /** What a reload of the page has brought back into the form. `UForm` tells the person of it; without one, `/keep/note` or a notice does. */
  kept: KeptWork
}

const disputeError = (isShown: boolean, cause?: unknown): Error =>
  Object.assign(new Error(isShown ? say.disputedShown : say.disputed, { cause }), {
    statusCode: 409,
    data: { code: 'STALE_RECORD' },
  })

function versionOf(row: object | undefined): Version {
  const version: unknown = row === undefined ? undefined : Reflect.get(row, 'updatedAt')
  return version instanceof Date || typeof version === 'string' ? version : undefined
}

/* Without a key a change of record goes unnoticed, and the typed input would carry over into another record. */
function defaultId(row: object): unknown {
  const id: unknown = Reflect.get(row, 'id')
  if (id === undefined)
    throw new Error('[nuxt-stack] useEditForm: у записи нет `id` — назовите её ключ настройкой `id`')
  return id
}

const unaskedError = (): Error =>
  Object.assign(new Error(sayKept.unsent), { statusCode: 409, data: { code: 'STALE_RECORD' } })

const isOlder = (left: Version, right: Version): boolean =>
  Boolean(left && right) && new Date(left!).getTime() < new Date(right!).getTime()

/* The number field a person types in: `UInputNumber` gives the number to its model only when he leaves it, and a new value of the model would
   take the place of what he has typed. */
const numberField = shallowRef<HTMLInputElement>()
let isHeeding = false

function heedNumbers(): void {
  if (isHeeding || typeof document === 'undefined') return
  isHeeding = true
  document.addEventListener(
    'input',
    (event) => {
      const [field] = event.composedPath()
      if (!(field instanceof HTMLInputElement) || field.role !== 'spinbutton' || !field.matches(':focus')) return
      if (field === numberField.value) return
      numberField.value = field
      /* After the handler of the field itself; a model without a value gets the number a tick later. */
      field.addEventListener('blur', () => void nextTick(() => (numberField.value = undefined)), { once: true })
    },
    { capture: true },
  )
}

/**
 * Edit form:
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
  keep,
}: EditFormOptions<Row, Fields>): EditForm<Row, Fields> {
  const read = (row: Row | undefined): Fields => clone(fields(row))
  const idOf = (row: Row | undefined): unknown => (row === undefined ? undefined : id(row))
  const keysOf = (value: Fields): (keyof Fields)[] =>
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Object.keys` forgets the field names */
    Object.keys(value) as (keyof Fields)[]

  interface Dispute {
    seen: Fields[keyof Fields]
    mine?: { value: Fields[keyof Fields] }
  }

  let row = record() ?? undefined
  idOf(row)
  /* The fields as the server knows them: what has been typed is the difference from them. */
  const saved = shallowRef(read(row))
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `reactive` unwraps refs, and the form fields have none */
  const state = reactive(clone(saved.value)) as Fields
  /* What the fields held at send time, or what the form itself put there later.
     Whatever differs from this was typed by the person while the request was in flight. */
  let shown = clone(saved.value)

  /* The server value the person saw in the field. A field the person has typed in keeps it, and its difference
     from `saved` is someone else's edit they don't know about: we don't silently overwrite it. */
  let known = saved.value
  /* The server reported someone else's edit before it arrived: the next read will bring it as already known. */
  let isWarned = false
  /* Disputed fields. `seen` is what the person saw before the dispute: if it comes back, there is nothing
     to dispute. `mine` is what to restore if the other value has been filled in. */
  const disputed = shallowRef<ReadonlyMap<keyof Fields, Dispute>>(new Map())
  const shownDisputes = new Map<keyof Fields, () => void>()
  let fillings = 0
  let outdated: Row | null | undefined
  let refusals = 0
  let refusal: unknown

  const isChangedField = (key: keyof Fields): boolean => !isSame(state[key], saved.value[key])

  /* What was typed before a reload goes the way of a live change: a value a colleague has changed since becomes a dispute. */
  const edited: EditedRecord = {
    state,
    open,
    keep,
    name: () => (row === undefined ? 'new' : `of ${JSON.stringify(idOf(row))}`),
    version: () => versionOf(row),
    isBefore: isOlder,
    fields: () =>
      keysOf(saved.value).map(
        (key) => [String(key), { from: known[key], to: state[key] }, isChangedField(key)] as const,
      ),
    bring(typedBefore) {
      const before: Partial<Fields> = {}
      for (const [name, { from, to }] of typedBefore) {
        /* oxlint-disable typescript/no-unsafe-type-assertion -- the names were compared with those of `state` */
        const key = name as keyof Fields
        before[key] = from as Fields[keyof Fields]
        state[key] = to as Fields[keyof Fields]
        /* oxlint-enable typescript/no-unsafe-type-assertion */
      }
      known = { ...known, ...before }
      noteDisputes(saved.value)
      return keysOf(saved.value).filter(isChangedField).length > 0
    },
    drop(names) {
      const left = new Map(disputed.value)
      for (const key of keysOf(saved.value)) {
        if (!names.has(String(key))) continue
        put(key, saved.value[key])
        known = { ...known, [key]: saved.value[key] }
        left.delete(key)
      }
      disputed.value = left
    },
  }
  const kept = keepEdits(edited)

  function put(key: keyof Fields, value: Fields[keyof Fields]): void {
    if (!isSame(state[key], value)) state[key] = clone(value)
    shown[key] = clone(value)
  }

  /* What was typed is forgotten, the fields hold what the server knows. */
  function settle(): void {
    for (const key of keysOf(saved.value)) put(key, saved.value[key])
    known = saved.value
    isWarned = false
    disputed.value = new Map()
    fillings += 1
    kept.settle()
  }

  function fill(next: Row | undefined): void {
    row = next
    saved.value = read(next)
    settle()
  }

  const isBehind = (next: Row): boolean => idOf(next) === idOf(row) && isOlder(versionOf(next), versionOf(row))

  /* The cache has not been re-read yet, but the form already knows a newer record, from the response to the
     previous save. Without `updatedAt` the cache itself shows this: it returns the same object as at the
     moment of the response. */
  function refill(next: Row | undefined): void {
    if (next !== undefined && (next === outdated || isBehind(next))) settle()
    else fill(next)
  }

  function adopt(next: Fields, isTyped: (key: keyof Fields) => boolean): void {
    for (const key of keysOf(next)) if (!isTyped(key)) put(key, next[key])
    saved.value = next
  }

  /* Which field a number is being typed for is not known, so what others have changed in those the person has not touched waits until he has
     left it, and then goes by the usual rule. */
  let isHeld = false
  function holdBack(next: Fields, isOwn: (key: keyof Fields) => boolean): void {
    if (numberField.value?.isConnected !== true) return
    for (const key of keysOf(next)) {
      if (isOwn(key) || isSame(next[key], saved.value[key])) continue
      next[key] = saved.value[key]
      isHeld = true
    }
  }
  function catchUp(): void {
    if (!isHeld || row === undefined) return
    isHeld = false
    merge(row)
  }

  const isBackTo = (key: keyof Fields, value: unknown): boolean => {
    const dispute = disputed.value.get(key)
    return dispute !== undefined && isSame(dispute.seen, value)
  }

  function noteDisputes(next: Fields): void {
    const found = new Map(disputed.value)
    for (const key of keysOf(next)) {
      const dispute = found.get(key)
      const isTheirs = isChangedField(key) && !isSame(known[key], next[key])
      /* Took the other value, added to it, and it was changed once more: this is a new dispute,
         the previous choice does not apply to it. */
      if (isTheirs && (dispute === undefined || dispute.mine !== undefined)) found.set(key, { seen: known[key] })
      else if (dispute !== undefined && dispute.mine === undefined && isBackTo(key, next[key])) found.delete(key)
    }
    disputed.value = found
  }

  /* The person was choosing between their own value and the other one: they have seen the other one. */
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
    /* A read started before the save arrives after it. */
    if (isBehind(next)) return
    const after = read(next)
    const typed = new Set(keysOf(after).filter(isChangedField))
    holdBack(after, (key) => typed.has(key))
    const isKept = (key: keyof Fields): boolean => typed.has(key) && !isWarned && !isBackTo(key, after[key])
    const seen = Object.fromEntries(
      keysOf(after).map((key) => [key, isKept(key) ? known[key] : after[key]]),
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- built from the field names */
    ) as Fields
    noteDisputes(after)
    known = seen
    if (isOlder(versionOf(row), versionOf(next))) isWarned = false
    adopt(after, (key) => typed.has(key))
    row = next
  }

  /* We don't use a vanished record: a colleague deleted it or it is being re-read, and the person needs what they typed. */
  watch(record, (next) => {
    if (next) merge(next)
    kept.look()
  })
  heedNumbers()
  watch(
    numberField,
    (field) => {
      if (field === undefined) catchUp()
    },
    { flush: 'sync' },
  )
  if (open !== undefined) {
    watch(open, (isOpen) => {
      if (!isOpen) return
      refill(record() ?? undefined)
      kept.look()
    })
  }
  kept.look()

  function changes(): Changes<Fields> {
    const changed = keysOf(saved.value).filter(isChangedField)
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- built from the field names */
    return Object.fromEntries(changed.map((key) => [key, clone(state[key]) ?? null])) as Changes<Fields>
  }

  /* Someone else's value that the person has not been told about yet. */
  const isUnseen = (key: keyof Fields): boolean => isChangedField(key) && !isSame(known[key], saved.value[key])
  const isDisputed = (): boolean => keysOf(saved.value).some(isUnseen)
  const isShown = (): boolean => keysOf(saved.value).every((key) => !isUnseen(key) || shownDisputes.has(key))

  /* The person has been told: the next «Сохранить» is their decision. */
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
    /* While the request was in flight, the form was opened for another record or for a new one. */
    if (idOf(row) !== idOf(target) || (target === undefined && filling !== fillings)) return answer
    const next: Row | undefined = answer ? Object.assign({}, row, answer) : undefined
    const wasSent = (key: keyof Fields): boolean => !isSame(sent[key], before[key])
    /* The response may be partial, even just `updatedAt`: a field it says nothing about is as it was sent. */
    const isWhole = answer && row !== undefined && Object.keys(row).every((key) => Object.hasOwn(answer, key))
    const answered = next === undefined ? { ...saved.value } : read(next)
    if (!isWhole) {
      for (const key of keysOf(sent)) {
        if (wasSent(key) && isSame(answered[key], before[key])) answered[key] = sent[key]
      }
    }
    /* A colleague's edit made after ours arrived before the response: the form already knows a newer record. */
    const isLate = next !== undefined && isBehind(next)
    const base = isLate ? saved.value : answered
    const typed = new Set(keysOf(base).filter((key) => !isSame(state[key], shown[key])))
    holdBack(base, (key) => typed.has(key) || wasSent(key))
    known = Object.fromEntries(
      keysOf(base).map((key) => [key, !typed.has(key) ? base[key] : wasSent(key) ? answered[key] : known[key]]),
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- built from the field names */
    ) as Fields
    isWarned = false
    if (next !== undefined && !isLate) row = next
    outdated = record()
    adopt(base, (key) => typed.has(key))
    disputed.value = new Map()
    noteDisputes(base)
    kept.settle()
    return answer
  }

  /* The server checks the whole record, but the dispute is only about what was typed. */
  async function submitOver<Answer extends SavedAnswer<Row>>(
    send: (changes: Changes<Fields>, updatedAt: Version) => Promise<Answer>,
  ): Promise<Answer> {
    /* By Enter: the field has given its number away, and the person is still in it. */
    catchUp()
    /* A form that saves on a change: nobody has asked for this one. */
    if (kept.isUnasked()) throw unaskedError()
    if (isDisputed()) refuse(disputeError(isShown()))
    const [target, filling, version] = [row, fillings, versionOf(row)]
    try {
      return await submit(send)
    } catch (error) {
      if (describeFailure(error).code !== 'STALE_RECORD') throw error
      const fresh = await refresh?.().catch(() => undefined)
      /* The form has been reopened meanwhile: nothing left to retry, but the person must learn what was not saved. */
      if (idOf(row) !== idOf(target) || filling !== fillings) throw error
      if (fresh) merge(fresh)
      /* The fresh record may also have arrived on its own: the cache gives it to the form before `refresh` finishes. */
      if (!isOlder(version, versionOf(row))) {
        isWarned = true
        return refuse(error)
      }
      if (isDisputed()) refuse(disputeError(isShown(), error))
      /* It was saved on the first try, but the response was lost. */
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the record is the same response, only read back */
      if (Object.keys(changes()).length === 0) return row as unknown as Answer
      return submit(send)
    }
  }

  let last: Promise<unknown> = Promise.resolve()
  let running: Promise<unknown> | undefined
  return {
    state,
    kept: kept.work,
    isChanged: computed(() => keysOf(saved.value).some(isChangedField)),
    changes,
    save<Answer extends SavedAnswer<Row>>(
      send: (changes: Changes<Fields>, updatedAt: Version) => Promise<Answer>,
    ): Promise<Answer> {
      const refusalsSeen = refusals
      const previous = running
      const attempt = last.then(async () => {
        /* Pressed twice: the person has not yet seen the refusal of the first, and after success there is nothing left to send. */
        if (refusals !== refusalsSeen) throw refusal
        if (previous !== undefined && Object.keys(changes()).length === 0) {
          /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- same record, same endpoint */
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
            /* Typed the same thing as the colleague: there is nothing to choose between. */
            .filter(([key, { mine }]) => mine !== undefined || isChangedField(key))
            .map(([key, { mine }]) => [key, { theirs: saved.value[key], isTaken: mine !== undefined }]),
          /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- built from the field names */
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
      /* While the other side's value was in place, the colleague restored the previous one: nothing left to dispute. */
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
