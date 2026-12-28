/* What the parts of one profile share: which section is open and the row it was opened for (both in the address, so that a look can be
   sent), whose visit it is, and the row whose new value is lit.

   An open section is one step of the history: opening the first one pushes it, going on to another replaces it, and closing takes that
   step back, once. An address naming a section that is not there is no such step: it is cleared before the push, and a section that goes
   away while open is closed. */

import { useRoute, useRouter } from 'nuxt/app'
import {
  computed,
  type ComputedRef,
  inject,
  type InjectionKey,
  onScopeDispose,
  provide,
  readonly,
  type Ref,
  shallowRef,
  watch,
} from 'vue'

import type { ProfileChatWords } from './types.ts'

export interface ProfileContext {
  /** An «enter as» visit: everything is seen, nothing is changed. */
  isVisit: Readonly<Ref<boolean>>
  /** The address the person signs in with. */
  email: ComputedRef<string | undefined>
  /** The words on the tile of the chat. */
  chat: ComputedRef<ProfileChatWords>
  /** The open section. */
  section: ComputedRef<string | undefined>
  /** The row the section was opened for: it is scrolled to and lit, and with `isEditing` its field is open. */
  row: ComputedRef<string | undefined>
  isEditing: Readonly<Ref<boolean>>
  /** `isEditing`: the person has pressed «Указать» and wants to type. */
  open: (section: string, row?: string, isEditing?: boolean) => void
  close: () => void
  /** The row whose value has just been saved. */
  saved: Readonly<Ref<string | undefined>>
  light: (row: string) => void
}

const KEY: InjectionKey<ProfileContext> = Symbol('nuxt-stack profile')
const LIT_MS = 1800

const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)

export function provideProfile(
  isVisit: Readonly<Ref<boolean>>,
  isThere: (section: string) => boolean,
  email: () => string | undefined,
  chat: () => boolean | ProfileChatWords,
): ProfileContext {
  const route = useRoute()
  const router = useRouter()
  const isEditing = shallowRef(false)
  const saved = shallowRef<string>()
  let fading: ReturnType<typeof setTimeout> | undefined
  const to = (section: string | undefined, row?: string) => ({
    query: { ...route.query, section, row },
    hash: route.hash,
  })
  const named = computed(() => textOf(route.query.section))
  const shown = computed(() => (named.value !== undefined && isThere(named.value) ? named.value : undefined))
  /* While the step back is on its way, a second closing would take one more: a drawer asks twice for one tap. */
  let isClosing = false
  onScopeDispose(
    router.afterEach(() => {
      isClosing = false
    }),
  )
  const context: ProfileContext = {
    isVisit,
    email: computed(email),
    chat: computed(() => {
      const words = chat()
      return typeof words === 'object' ? words : { title: 'Чат с поддержкой', write: 'Написать поддержке' }
    }),
    section: named,
    row: computed(() => textOf(route.query.row)),
    isEditing: readonly(isEditing),
    open(section, row, editing = false) {
      isEditing.value = editing
      if (shown.value !== undefined) void router.replace(to(section, row))
      else if (named.value === undefined) void router.push(to(section, row))
      else void router.replace(to(undefined)).then(() => router.push(to(section, row)))
    },
    close() {
      isEditing.value = false
      if (isClosing || named.value === undefined) return
      /* A section that came with the address of the page has no step of its own to take back. */
      const closed = to(undefined)
      if (router.options.history.state['back'] === router.resolve(closed).fullPath) {
        isClosing = true
        router.back()
      } else void router.replace(closed)
    },
    saved: readonly(saved),
    light(row) {
      saved.value = row
      clearTimeout(fading)
      fading = setTimeout(() => {
        saved.value = undefined
      }, LIT_MS)
    },
  }
  /* Left in the address, it would open by itself when it came back. */
  watch(shown, (now, before) => {
    if (now === undefined && before !== undefined && named.value === before) context.close()
  })
  provide(KEY, context)
  return context
}

export function useProfileContext(): ProfileContext {
  const context = inject(KEY)
  if (context === undefined) throw new Error('[nuxt-stack] a part of the profile stands outside `<ProfileBoard>`')
  return context
}
