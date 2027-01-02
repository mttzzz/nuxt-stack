/* `UForm` OVER A RELOAD, with not a line in a project: what the person has changed in its `state` is offered to him when the same form is there
   again. By the state and not through the fields of the page: a list, a date or an editor cannot be typed into.

   It is the component of Nuxt UI itself with a longer `setup`, not one around it: refs, types and styles stay as they were. */

import UForm from '@nuxt/ui/components/Form.vue'
import {
  type ComponentInternalInstance,
  getCurrentInstance,
  isReactive,
  onBeforeUnmount,
  onMounted,
  type SetupContext,
  toRaw,
  watch,
} from 'vue'

import { clone, isObject } from '../forms/values.ts'
import { keepDraft } from './draft.ts'
import { type Keeper, keepers, keeping } from './keepers.ts'
import { placeOf } from './places.ts'
import { heedSecrets } from './secrets.ts'
import { ask, heedPresses, unask } from './sending.ts'
import { startKeeping, survives } from './store.ts'
import { busyOf, formOf, tell, workOf } from './work.ts'

/* What of `UForm` is used. */
interface Props {
  state?: unknown
  name?: string | undefined
  nested?: boolean | undefined
  onSubmit?: unknown
}
interface Exposed {
  dirtyFields: ReadonlySet<unknown>
  loading: { value: boolean }
  submit: () => Promise<void>
}

const AFTER_MS = 100

/** The component whose template has the form: between them are those of the window it stands in. */
function ownerOf(instance: ComponentInternalInstance): ComponentInternalInstance | null {
  const owner: unknown = Reflect.get(instance.vnode, 'ctx')
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Vue keeps it on every vnode and leaves it out of the types
  return (owner as ComponentInternalInstance | null | undefined) ?? instance.parent
}

const windowOf = (form: HTMLElement): Element | null => form.closest('[role="dialog"]')
const titleOf = (form: HTMLElement): string => {
  const id = windowOf(form)?.getAttribute('aria-labelledby')
  return (id && document.getElementById(id)?.textContent.trim()) || ''
}

/** The form of a state that `useEditForm` has made: only the word about it is drawn here. */
function drawFor(props: Props, instance: ComponentInternalInstance, isBusy: () => boolean): boolean {
  const { state } = props
  const raw = isObject(state) ? toRaw(state) : undefined
  const work = workOf(raw, isReactive(state) ? null : ownerOf(instance))
  if (work === undefined) return false
  let stop: (() => void) | undefined
  onMounted(() => {
    const form: unknown = instance.proxy?.$el
    if (!(form instanceof HTMLElement)) return
    formOf.set(work, form)
    busyOf.set(work, isBusy)
    stop = tell(work, form)
  })
  onBeforeUnmount(() => {
    formOf.delete(work)
    stop?.()
  })
  return true
}

function keepState(
  props: Props,
  instance: ComponentInternalInstance,
  exposed: () => Exposed | undefined,
  isBusy: () => boolean,
): void {
  const owner = ownerOf(instance)
  let form: HTMLElement | undefined
  let stopWord: (() => void) | undefined
  /* Asked for each time: a project may put another object there. */
  const now = (): Record<string, unknown> => (isObject(props.state) ? props.state : {})

  /* What the fields were changed from. Until the person acts, whatever fills the form moves it. */
  let before = clone({ ...now() })
  let hasActed = false

  /* Where it stands now: the window may have been given another record meanwhile. */
  const name = (): string | undefined =>
    form?.isConnected ? `form ${placeOf(owner)} ${props.name ?? ''} ${titleOf(form)}` : undefined
  const draft = keepDraft(
    {
      name,
      /* A window may be opened over any row, and an id beside it need not be that of the row. */
      isSure: () => Boolean(props.name) || (form !== undefined && windowOf(form) === null),
      now,
      before: () => before,
      put(changes) {
        act()
        const state = now()
        for (const [key, { to }] of changes) state[key] = clone(to)
      },
      form: () => form,
      keep: {},
      isBusy,
    },
    isKept,
  )
  const { work } = draft
  const keeper: Keeper = { name, save: draft.save }
  function isKept(): boolean {
    return survives(keeper)
  }

  function follow(): void {
    if (hasActed) return
    before = clone({ ...now() })
    draft.look()
  }
  /* Not while he types: every letter would walk through the whole state. */
  let stopFollowing: (() => void) | undefined
  function startFollowing(): void {
    stopFollowing?.()
    hasActed = false
    stopFollowing = watch(now, follow, { deep: true, flush: 'post' })
  }
  startFollowing()
  /* The same component for another record: what was typed for the one before is not its own. */
  watch(
    () => placeOf(owner),
    () => {
      draft.reset()
      startFollowing()
      follow()
    },
    { flush: 'post' },
  )

  function act(): void {
    hasActed = true
    stopFollowing?.()
  }
  /* The hidden twin of a list says the same when the project fills it. */
  const actOnInput = ({ isTrusted }: Event): void => {
    if (isTrusted) act()
  }
  /* A button may add a row. A list or a tick says so to its form, a text field to the page. */
  const actOnPress = ({ target }: Event): void => {
    if (target instanceof Element && target.closest('button:not([type="submit"])') !== null) act()
  }
  watch(() => exposed()?.dirtyFields.size ?? 0, act, { flush: 'sync' })

  onMounted(() => {
    const element: unknown = instance.proxy?.$el
    if (!(element instanceof HTMLElement)) return
    form = element
    form.addEventListener('input', actOnInput, true)
    form.addEventListener('click', actOnPress, true)
    formOf.set(work, form)
    stopWord = tell(work, form)
    keepers.add(keeper)
    draft.look()
  })
  onBeforeUnmount(() => {
    draft.stop()
    keepers.delete(keeper)
    stopWord?.()
  })
}

/** With a longer `setup`. */
function withKeeping<Component>(form: Component): Component {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the options of the component, which its public type leaves out
  const component = form as { setup: (props: Props, context: SetupContext) => unknown }
  const { setup } = component
  component.setup = (props, { attrs, slots, emit, expose }) => {
    const instance = getCurrentInstance()
    if (keeping.parts === undefined || instance === null || props.nested === true) {
      return setup(props, { attrs, slots, emit, expose })
    }
    let exposed: Exposed | undefined
    let isRefused = false
    const render = setup(props, {
      attrs,
      slots,
      emit(event, ...args) {
        if (event === 'error') {
          isRefused = true
          unask()
        }
        emit(event, ...args)
      },
      expose(own) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what `UForm` exposes
        const parts = own as unknown as Exposed
        exposed = parts
        expose({
          ...parts,
          submit() {
            ask()
            return parts.submit()
          },
        })
      },
    })
    startKeeping()
    heedSecrets()
    heedPresses()
    /* The write goes out a moment after the handler has ended, if that only starts a mutation. */
    let busyAt = Number.NEGATIVE_INFINITY
    watch(
      () => exposed?.loading.value === true,
      (isRunning) => {
        if (isRunning) return
        if (!isRefused) busyAt = performance.now()
        isRefused = false
      },
      { flush: 'sync' },
    )
    const isBusy = (): boolean => exposed?.loading.value === true || performance.now() - busyAt < AFTER_MS
    const { state, onSubmit } = props
    /* A copy made for the check of the fields cannot be filled back, and a form that nobody submits may save by itself on a change. */
    if (
      !drawFor(props, instance, isBusy) &&
      isReactive(state) &&
      onSubmit !== undefined &&
      keeping.parts.forms !== false
    ) {
      keepState(props, instance, () => exposed, isBusy)
    }
    return render
  }
  return form
}

export default withKeeping(UForm)
