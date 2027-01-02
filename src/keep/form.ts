/* `UForm` OVER A RELOAD, with not a line in a project: it keeps what the person has changed in its `state`, and fills it back when the same form
   is there again and holds what he had changed it from. Not through the fields of the page: a list, a date or an editor cannot be typed into.

   It is the component of Nuxt UI itself with a longer `setup`, not one around it: refs, types and styles stay as they were. */

import UForm from '@nuxt/ui/components/Form.vue'
import {
  type ComponentInternalInstance,
  getCurrentInstance,
  isReactive,
  nextTick,
  onBeforeUnmount,
  onMounted,
  type SetupContext,
  toRaw,
  watch,
} from 'vue'

import { clone, isObject, isSame } from '../forms/values.ts'
import { writes } from '../version/state.ts'
import { type Change, packFields, unpackFields } from './fields.ts'
import { type Keeper, keepers, keeping } from './keepers.ts'
import { placeOf } from './places.ts'
import { heedPasswords } from './secrets.ts'
import { claim, startKeeping, survives, whenKnown } from './store.ts'
import { createWork, formOf, NOTHING, tell, workOf } from './work.ts'

/* What of `UForm` is used. */
interface Props {
  state?: unknown
  name?: string | undefined
  nested?: boolean | undefined
  onSubmit?: unknown
}
interface Exposed {
  dirtyFields: ReadonlySet<unknown>
}

/* A field the project clears or loads anew is filled again; a form that insists is left alone. */
const TRIES = 4
/* How long a form is quiet before its fields count as changed by somebody. */
const QUIET_MS = 2_000

/** The component whose template has the form: between them are those of the window it stands in. */
function ownerOf(instance: ComponentInternalInstance): ComponentInternalInstance | null {
  const owner: unknown = Reflect.get(instance.vnode, 'ctx')
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Vue keeps it on every vnode and leaves it out of the types
  return (owner as ComponentInternalInstance | null | undefined) ?? instance.parent
}

const titleOf = (form: HTMLElement): string => {
  const id = form.closest('[role="dialog"]')?.getAttribute('aria-labelledby')
  return (id && document.getElementById(id)?.textContent.trim()) || ''
}

/** The form of a state that `useEditForm` has made: only the word about it is drawn here. */
function drawFor(props: Props, instance: ComponentInternalInstance): boolean {
  const { state } = props
  const raw = isObject(state) ? toRaw(state) : undefined
  const work = workOf(raw, isReactive(state) ? null : ownerOf(instance))
  if (work === undefined) return false
  let stop: (() => void) | undefined
  onMounted(() => {
    const form: unknown = instance.proxy?.$el
    if (!(form instanceof HTMLElement)) return
    formOf.set(work, form)
    stop = tell(work, form)
  })
  onBeforeUnmount(() => {
    formOf.delete(work)
    stop?.()
  })
  return true
}

function keepState(
  state: Record<string, unknown>,
  props: Props,
  instance: ComponentInternalInstance,
  exposed: () => Exposed | undefined,
): void {
  const place = placeOf(ownerOf(instance))
  let form: HTMLElement | undefined
  let stopWord: (() => void) | undefined

  /* What the fields were changed from. Until the person acts, whatever fills the form moves it. */
  let base = clone({ ...state })
  let hasActed = false
  /* What has come back: put into the fields, or waiting for a form that is still loading or that somebody has changed. */
  const returned = new Map<string, Change>()
  const waiting = new Map<string, Change>()
  let sent: { fields: Record<string, unknown>; at: number; failed: number; isOnItsWay?: boolean } | undefined

  /* A write has gone through since the form was submitted, and none has failed. */
  const isSaved = (): boolean =>
    sent !== undefined && writes.inFlight === 0 && writes.endedAt > sent.at && writes.failed === sent.failed
  const baseNow = (): Record<string, unknown> => (sent !== undefined && isSaved() ? sent.fields : base)

  /* The browser cuts a request off before the page hears that it leaves: `beforeunload` is the last to see it. */
  function noteWay(): void {
    if (sent && writes.inFlight > 0) sent.isOnItsWay = writes.endedAt <= sent.at
  }

  const keeper: Keeper = {
    name: () => (form?.isConnected ? `form ${place} ${props.name ?? ''} ${titleOf(form)}` : undefined),
    save() {
      const from = baseNow()
      const all = Object.entries(state).map(([key, to]) => [key, waiting.get(key) ?? { from: from[key], to }] as const)
      const kept = packFields({
        all,
        isChanged: (key) => waiting.has(key) || !isSame(state[key], from[key]),
        keep: {},
        form,
      })
      noteWay()
      return kept && { ...kept, isUnsure: sent?.isOnItsWay === true }
    },
  }

  const work = createWork({
    isKept: () => survives(keeper),
    undo() {
      for (const [key, { from }] of returned) state[key] = clone(from)
      returned.clear()
      waiting.clear()
      hide()
    },
    insist() {
      for (const [key, change] of waiting) {
        base[key] = clone(state[key])
        state[key] = clone(change.to)
        returned.set(key, { from: base[key], to: change.to })
      }
      waiting.clear()
      Object.assign(work, { isReturned: true, isOutdated: false })
    },
  })
  function hide(): void {
    Object.assign(work, NOTHING)
  }

  const tries = new Map<string, number>()
  const mayPut = (key: string): boolean => (tries.get(key) ?? 0) < TRIES
  let isSettling = false
  async function settleDown(): Promise<void> {
    await nextTick()
    await nextTick()
    isSettling = false
  }
  function putBack(key: string, change: Change): void {
    tries.set(key, (tries.get(key) ?? 0) + 1)
    waiting.delete(key)
    returned.set(key, change)
    state[key] = clone(change.to)
    isSettling = true
    void settleDown()
  }

  let quiet: ReturnType<typeof setTimeout> | undefined
  function fill(): void {
    for (const [key, change] of waiting) {
      if (isSame(state[key], change.to)) waiting.delete(key)
      else if (isSame(state[key], change.from) && mayPut(key)) putBack(key, change)
    }
    work.isReturned = returned.size > 0
    work.isOutdated = false
    clearTimeout(quiet)
    if (waiting.size > 0) quiet = setTimeout(() => (work.isOutdated = waiting.size > 0), QUIET_MS)
  }

  /* The record has come, or has been read anew. What was filled back into an empty form goes into it too. */
  function follow(): void {
    for (const [key, change] of returned) {
      if (isSame(state[key], change.to)) continue
      /* A list that depends on another one is cleared by a `watch` of the project right after both are filled. */
      if (isSettling && mayPut(key)) putBack(key, change)
      else {
        returned.delete(key)
        waiting.set(key, change)
      }
    }
    base = clone({ ...state })
    for (const [key, { from }] of returned) base[key] = from
    if (waiting.size > 0) fill()
  }
  const stopFollowing = watch(() => state, follow, { deep: true, flush: 'post' })

  function act(): void {
    if (hasActed) return
    hasActed = true
    stopFollowing()
  }
  /* A list or a tick says so to its form, a text field to the page, and a button may add a row. */
  const actOnInput = ({ isTrusted }: Event): void => {
    /* The hidden twin of a list says the same when it is filled back. */
    if (isTrusted) act()
  }
  const actOnPress = ({ target }: Event): void => {
    if (target instanceof Element && target.closest('button') !== null) act()
  }
  watch(() => exposed()?.dirtyFields.size ?? 0, act, { flush: 'sync' })

  function submitted(): void {
    sent = { fields: clone({ ...state }), at: Date.now(), failed: writes.failed }
    hide()
  }

  onMounted(() => {
    const element: unknown = instance.proxy?.$el
    if (!(element instanceof HTMLElement)) return
    form = element
    form.addEventListener('input', actOnInput, true)
    form.addEventListener('click', actOnPress, true)
    form.addEventListener('submit', submitted, true)
    addEventListener('beforeunload', noteWay)
    formOf.set(work, form)
    stopWord = tell(work, form)
    keepers.add(keeper)
    whenKnown(() => {
      const name = keeper.name()
      const kept = name === undefined ? undefined : claim(name)
      if (kept === undefined || hasActed) return
      const { fields, files, hasGaps } = unpackFields(kept, { ...state })
      for (const [key, change] of fields) waiting.set(key, change)
      Object.assign(work, { files, hasGaps, isUnsure: isObject(kept) && kept.isUnsure === true })
      fill()
    })
  })
  onBeforeUnmount(() => {
    keepers.delete(keeper)
    removeEventListener('beforeunload', noteWay)
    clearTimeout(quiet)
    stopWord?.()
  })
}

/** With a longer `setup`. */
function withKeeping<Component>(form: Component): Component {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the options of the component, which its public type leaves out
  const component = form as { setup: (props: Props, context: SetupContext) => unknown }
  const { setup } = component
  component.setup = (props, { attrs, slots, emit, expose }) => {
    let exposed: Exposed | undefined
    const render = setup(props, {
      attrs,
      slots,
      emit,
      expose(own) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what `UForm` exposes
        exposed = own as Exposed | undefined
        expose(own)
      },
    })
    const instance = getCurrentInstance()
    if (keeping.isOn === true && instance !== null && props.nested !== true) {
      startKeeping()
      heedPasswords()
      const { state, onSubmit } = props
      /* A copy made for the check of the fields cannot be filled back, and a form that nobody submits may save by itself on a change. */
      if (!drawFor(props, instance) && isObject(state) && isReactive(state) && onSubmit !== undefined) {
        keepState(state, props, instance, () => exposed)
      }
    }
    return render
  }
  return form
}

export default withKeeping(UForm)
