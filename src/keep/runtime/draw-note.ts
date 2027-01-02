/* Puts the word at a form the project has drawn: inside, above the first field; above a form whose fields stand in one row. Without a form it is a
   notice. An application of its own would not have the settings of the portal, so it is a root of the same one. */

import { useToast } from '@nuxt/ui/composables/useToast'
import { useNuxtApp } from 'nuxt/app'
import { type AppContext, h, render, watch } from 'vue'

import KeptNote from '../note.vue'
import { wordsOf } from '../told.ts'
import type { KeptWork } from '../types.ts'

/* Where the form itself leaves less between its fields. */
const GAP = 8

function drawAt(work: KeptWork, form: HTMLElement, context: AppContext): () => void {
  const place = document.createElement('div')
  place.style.gridColumn = '1 / -1'
  const { display, flexDirection } = getComputedStyle(form)
  if (display.endsWith('flex') && flexDirection.startsWith('row')) form.before(place)
  else form.prepend(place)
  const note = h(KeptNote, { of: work })
  note.appContext = context
  render(note, place)
  const next = place.nextElementSibling
  if (next && next.getBoundingClientRect().top - place.getBoundingClientRect().bottom < GAP) {
    place.style.marginBottom = '0.75rem'
  }
  return () => {
    render(null, place)
    place.remove()
  }
}

const ID = 'nuxt-stack-kept'

function drawNotice(work: KeptWork): () => void {
  const toast = useToast()
  const stop = watch(
    () => wordsOf(work),
    (words) => {
      const [first, ...rest] = words
      if (first === undefined) {
        toast.remove(ID)
        return
      }
      const actions = words.flatMap(({ ways }) => ways).map(({ label, go }) => ({ label, onClick: go }))
      /* Nothing else says it, and the form may be below. */
      toast.add({
        id: ID,
        title: first.text,
        ...(rest.length > 0 && { description: rest.map(({ text }) => text).join(' ') }),
        color: 'neutral',
        duration: 30_000,
        actions,
      })
    },
    { immediate: true },
  )
  return () => {
    stop()
    toast.remove(ID)
  }
}

export function draw(work: KeptWork, form?: HTMLElement): () => void {
  /* oxlint-disable-next-line no-underscore-dangle -- the only place the context of an application is found at */
  return form ? drawAt(work, form, useNuxtApp().vueApp._context) : drawNotice(work)
}
