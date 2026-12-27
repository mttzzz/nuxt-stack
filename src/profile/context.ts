/* What the parts of one profile share: which section is open and the row it was opened for (both in the address, so that a look can be
   sent), whose visit it is, and the row whose new value is lit. */

import { useRoute, useRouter } from 'nuxt/app'
import { computed, type ComputedRef, inject, type InjectionKey, provide, readonly, type Ref, shallowRef } from 'vue'

export interface ProfileContext {
  /** An «enter as» visit: everything is seen, nothing is changed. */
  isVisit: Readonly<Ref<boolean>>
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

export function provideProfile(isVisit: Readonly<Ref<boolean>>): ProfileContext {
  const route = useRoute()
  const router = useRouter()
  const isEditing = shallowRef(false)
  const saved = shallowRef<string>()
  let fading: ReturnType<typeof setTimeout> | undefined
  const to = (section: string | undefined, row?: string) => ({
    query: { ...route.query, section, row },
    hash: route.hash,
  })
  const context: ProfileContext = {
    isVisit,
    section: computed(() => textOf(route.query.section)),
    row: computed(() => textOf(route.query.row)),
    isEditing: readonly(isEditing),
    open(section, row, editing = false) {
      isEditing.value = editing
      /* The first section opened is a step of the history, so that Back closes it. */
      if (context.section.value === undefined) void router.push(to(section, row))
      else void router.replace(to(section, row))
    },
    close() {
      isEditing.value = false
      /* That step is taken back; a section that came with the address of the page has none. */
      const closed = to(undefined)
      if (router.options.history.state['back'] === router.resolve(closed).fullPath) router.back()
      else void router.replace(closed)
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
  provide(KEY, context)
  return context
}

export function useProfileContext(): ProfileContext {
  const context = inject(KEY)
  if (context === undefined) throw new Error('[nuxt-stack] a part of the profile stands outside `<ProfileBoard>`')
  return context
}
