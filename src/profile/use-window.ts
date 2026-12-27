/* THE WINDOWS OF THE ROWS come from the network when they are first wanted. The `.vue` import stays with the caller: a `.ts` file cannot
   name one without a declaration. */

import { type Component, computed, type ComputedRef, markRaw, type Ref, shallowRef } from 'vue'

import type { ProfileQuestion } from './types.ts'

type Load = () => Promise<{ default: Component }>

export function useWindow(load: Load) {
  const component = shallowRef<Component>()
  const isOpen = shallowRef(false)
  const isUnopened = shallowRef(false)
  async function open(): Promise<void> {
    isUnopened.value = false
    try {
      component.value ??= markRaw((await load()).default)
    } catch {
      isUnopened.value = true
      return
    }
    isOpen.value = true
  }
  return {
    component,
    isOpen,
    failure: computed(() =>
      isUnopened.value ? 'Не открылось: нет связи. Обновите страницу, когда она вернётся.' : undefined,
    ),
    open,
  }
}

export interface Question {
  component: Ref<Component | undefined>
  isOpen: Ref<boolean>
  failure: ComputedRef<string | undefined>
  /** What the window shows; the last one stays while it closes. */
  asked: Ref<ProfileQuestion | undefined>
  /** `then` runs on the «yes», after the window has begun to close. */
  ask: (question: ProfileQuestion, then: () => unknown) => void
  yes: () => void
}

/** The question before what cannot be taken back. */
export function useQuestion(load: Load): Question {
  const { component, isOpen, failure, open } = useWindow(load)
  const asked = shallowRef<ProfileQuestion>()
  let pending: (() => unknown) | undefined
  return {
    component,
    isOpen,
    failure,
    asked,
    ask(question, then) {
      asked.value = question
      pending = then
      void open()
    },
    yes() {
      isOpen.value = false
      void pending?.()
      pending = undefined
    },
  }
}
