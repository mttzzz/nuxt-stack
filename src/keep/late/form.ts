/* WHAT A `UForm` OF THE PAGE HOLDS, KEPT. It is attached to a form that is drawn already as well as to one that is being set up. */

import {
  type ComponentInternalInstance,
  effectScope,
  isReactive,
  onBeforeUnmount,
  onMounted,
  type Ref,
  toRaw,
  watch,
} from 'vue'

import { clone, isObject, isSame } from '../../forms/values.ts'
import type { FormProps, FoundForm } from '../form.ts'
import { type Keeper, keepers, keeping } from '../keepers.ts'
import type { KeptWork } from '../types.ts'
import { belongsTo, registerForm } from './belonging.ts'
import { keepDraft } from './draft.ts'
import type { Values } from './fields.ts'
import { addressOf, idsAround, placeOf } from './places.ts'
import { heedSecrets } from './secrets.ts'
import { ask, heedPresses } from './sending.ts'
import { busyOf, formOf, handledOf, newWork, tell, titleOf, windowOf, workOf } from './stand.ts'
import { startKeeping, survives } from './store.ts'

/* What `UForm` exposes. */
interface Exposed {
  loading: Ref<boolean>
  errors: Ref<readonly unknown[]>
  submit: () => Promise<void>
}

const AFTER_MS = 100

/* A `reactive` of a page lives longer than the window over it: closed and opened again, it still holds what was typed. */
const left = new WeakMap<object, { before: Values; values: Values }>()

/** The component whose template has the form: between them are those of the window it stands in. */
function ownerOf(instance: ComponentInternalInstance): ComponentInternalInstance | null {
  const owner: unknown = Reflect.get(instance.vnode, 'ctx')
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Vue keeps it on every vnode and leaves it out of the types
  return (owner as ComponentInternalInstance | null | undefined) ?? instance.parent
}

function onceMounted(instance: ComponentInternalInstance, run: (form: HTMLElement) => void): void {
  const start = (): void => {
    const form: unknown = instance.proxy?.$el
    if (form instanceof HTMLElement) run(form)
  }
  if (instance.isMounted) start()
  else onMounted(start, instance)
}

/** The form of a state that `useEditForm` has made: only the word about it is drawn here. */
function drawFor(work: KeptWork, instance: ComponentInternalInstance, isBusy: () => boolean): void {
  let stop: (() => void) | undefined
  onceMounted(instance, (form) => {
    formOf.set(work, form)
    busyOf.set(work, isBusy)
    stop = tell(work, form)
  })
  onBeforeUnmount(() => {
    formOf.delete(work)
    stop?.()
  }, instance)
}

/* What a person does in a form. An editor writes its text itself: a paste or a hotkey is no `input`, and a letter is in the state before that
   event comes. */
const ACTS = [
  'input',
  'change',
  'click',
  'pointerdown',
  'pointerup',
  'pointermove',
  'mousedown',
  'focusin',
  'beforeinput',
  'keydown',
  'paste',
  'cut',
  'drop',
]
/** Whether the person is acting in the form at this moment: what changes now he has changed, whatever else fills it. */
function heedActs(form: () => HTMLElement | undefined): { isActing: () => boolean; act: () => void; stop: () => void } {
  let isActing = false
  function act(): void {
    if (isActing) return
    isActing = true
    setTimeout(() => {
      isActing = false
    })
  }
  const end = new AbortController()
  for (const type of ACTS) {
    document.addEventListener(
      type,
      (event) => {
        const { target, isTrusted } = event
        if (!isTrusted || !(target instanceof Element)) return
        if (event instanceof PointerEvent && event.type === 'pointermove' && event.buttons === 0) return
        const own = form()
        if (!isActing && own && belongsTo(own, target)) act()
      },
      { capture: true, passive: true, signal: end.signal },
    )
  }
  return { isActing: () => isActing, act, stop: () => end.abort() }
}

/** Returns what has to hear that the handler of the form has ended. */
function keepState(
  { instance, route, before: untouched }: FoundForm,
  props: FormProps,
  isBusy: () => boolean,
): (isRefused: boolean) => void {
  const owner = ownerOf(instance)
  const address = addressOf(owner, route)
  let form: HTMLElement | undefined
  let stopWord: (() => void) | undefined
  /* Asked for each time: a project may put another object there. */
  const now = (): Record<string, unknown> => (isObject(props.state) ? props.state : {})
  const acts = heedActs(() => form)

  /* What the fields were changed from. What the project fills moves it, what the person changes does not. */
  const old = left.get(toRaw(now()))
  const isSameAsLeft = old !== undefined && isSame(old.values, { ...now() })
  let before: Values = isSameAsLeft ? old.before : (untouched ?? clone({ ...now() }))
  let hasActed = !isSame(before, { ...now() })

  /* Where it stands now: the window may have been given another record meanwhile. */
  const title = (): string => (form ? titleOf(form) : '')
  const name = (): string | undefined =>
    form?.isConnected ? `form ${placeOf(owner)} ${props.name ?? ''} ${title()}` : undefined
  const work = newWork()
  const draft = keepDraft(
    {
      spot() {
        const own = name()
        return own === undefined ? undefined : { name: own, path: address.where() }
      },
      title,
      /* A window may be opened over any row, and an id beside it need not be that of the row. */
      hasId: () =>
        Boolean(props.name) ||
        (form !== undefined && windowOf(form) === null && (address.hasId() || idsAround(owner).length > 0)),
      now,
      before: () => before,
      put(changes) {
        acts.act()
        const state = now()
        for (const [key, { to }] of changes) state[key] = clone(to)
      },
      saved(values) {
        const state = now()
        const next = { ...before }
        for (const key of Object.keys(state)) {
          /* Emptied by now, or typed since. */
          if (!isSame(state[key], before[key])) next[key] = clone(values[key])
        }
        before = next
        hasActed = !isSame(before, { ...state })
      },
      form: () => form,
      keep: {},
      isBusy,
    },
    work,
  )
  const keeper: Keeper = {
    name,
    path: address.where,
    title,
    save: draft.save,
    asks: () => (draft.isAsking() ? form : undefined),
  }
  work.isKept = () => survives(keeper)

  /* Each field on its own, so that a letter does not walk through the whole state. */
  const scope = effectScope()
  const followed = new Set<string>()
  let changed = new Set<string>()
  let isHis = false
  function note(key: string): void {
    if (changed.size === 0) queueMicrotask(settle)
    changed.add(key)
    isHis ||= acts.isActing()
  }
  function settle(): void {
    const keys = [...changed]
    const wasHis = isHis
    changed = new Set()
    isHis = false
    /* One field alone is the end of something he has begun: a file that is uploaded, words that were dictated. */
    if (wasHis || (hasActed && keys.length === 1)) {
      hasActed = true
      return
    }
    const state = now()
    before = { ...before, ...Object.fromEntries(keys.map((key) => [key, clone(state[key])])) }
    if (hasActed) draft.refilled()
    else draft.look()
  }
  const follow = (keys: readonly string[]): void =>
    scope.run(() => {
      for (const key of keys) {
        if (followed.has(key)) continue
        followed.add(key)
        watch(
          () => now()[key],
          () => note(key),
          { deep: true, flush: 'post' },
        )
      }
    })
  follow(Object.keys(now()))
  watch(
    () => Object.keys(now()),
    (keys) => {
      const fresh = keys.filter((key) => !followed.has(key))
      follow(fresh)
      for (const key of fresh) note(key)
    },
    { flush: 'post' },
  )

  /* The same component for another record: what was typed for the one before is not its own. */
  watch(
    () => [placeOf(owner), props.name, address.record()].join(' '),
    () => {
      draft.reset()
      before = clone({ ...now() })
      hasActed = false
      draft.look()
    },
    { flush: 'post' },
  )
  watch(address.where, draft.move, { flush: 'post' })

  onceMounted(instance, (element) => {
    form = element
    formOf.set(work, form)
    stopWord = tell(work, form)
    keepers.add(keeper)
    draft.look()
  })
  onBeforeUnmount(() => {
    draft.stop()
    scope.stop()
    acts.stop()
    left.set(toRaw(now()), { before, values: clone({ ...now() }) })
    keepers.delete(keeper)
    stopWord?.()
  }, instance)
  return draft.handled
}

/* Called in the scope of the form. */
function attach(found: FoundForm): void {
  const { instance } = found
  const props = instance.props as FormProps
  startKeeping()
  heedSecrets()
  heedPresses()
  onceMounted(instance, (element) => onBeforeUnmount(registerForm(element, instance), instance))
  let handled: ((isRefused: boolean) => void) | undefined
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what `UForm` exposes
  const form = instance.exposed as unknown as Exposed
  const { submit } = form
  /* The project itself asks it to send. */
  form.submit = () => {
    const element: unknown = instance.proxy?.$el
    if (element instanceof HTMLElement) ask(element)
    return submit()
  }
  /* The write goes out a moment after the handler has ended, if that only starts a mutation. */
  let busyAt = Number.NEGATIVE_INFINITY
  const isRefused = (): boolean => form.errors.value.length > 0
  watch(
    () => form.loading.value,
    (isRunning) => {
      if (isRunning) return
      if (!isRefused()) busyAt = performance.now()
      handled?.(isRefused())
    },
    { flush: 'sync' },
  )
  /* A form that does not say it is busy is refused all the same. */
  watch(form.errors, () => isRefused() && handled?.(true), { flush: 'sync' })
  const isBusy = (): boolean => form.loading.value || performance.now() - busyAt < AFTER_MS
  const { state, onSubmit } = props
  const raw = isObject(state) ? toRaw(state) : undefined
  const work = workOf(raw, isReactive(state) ? null : ownerOf(instance))
  if (work) {
    drawFor(work, instance, isBusy)
    handled = (isOver) => handledOf.get(work)?.(isOver)
  } else if (
    /* A copy made for the check of the fields cannot be filled back, and a form that nobody submits may save by itself on a change. */
    isReactive(state) &&
    onSubmit !== undefined &&
    keeping.parts?.forms !== false &&
    keeping.isDeaf !== true
  ) {
    handled = keepState(found, props, isBusy)
  }
}

export function attachForm(found: FoundForm): void {
  const scope = effectScope(true)
  onBeforeUnmount(() => scope.stop(), found.instance)
  scope.run(() => attach(found))
}
