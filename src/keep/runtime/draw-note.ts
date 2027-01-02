/* Puts the word at a form the project has drawn: inside, above the first field; above a form whose fields stand in one row. Without a form it is a
   notice. An application of its own would not have the settings of the portal, so it is a root of the same one. */

import { useToast } from '@nuxt/ui/composables/useToast'
import type { NuxtApp } from 'nuxt/app'
import { type AppContext, h, render, watch } from 'vue'

import { say } from '../../words/keep/index.ts'
import KeptNote from '../note.vue'
import type { KeptWork } from '../types.ts'
import { isTold } from '../work.ts'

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
    () => isTold(work),
    (isSaid) => {
      if (!isSaid) {
        toast.remove(ID)
        return
      }
      const files = work.files.length > 0 ? say.files(work.files.join(', ')) : undefined
      toast.add({
        id: ID,
        title: work.isReturned ? (work.hasGaps ? say.partly : say.returned) : files,
        ...(work.isReturned && files !== undefined && { description: files }),
        color: 'neutral',
        ...(work.isReturned && { actions: [{ label: say.undo, onClick: () => work.undo() }] }),
      })
    },
    { immediate: true },
  )
  return () => {
    stop()
    toast.remove(ID)
  }
}

export const drawerOf =
  (nuxtApp: NuxtApp) =>
  (work: KeptWork, form?: HTMLElement): (() => void) => {
    /* oxlint-disable-next-line no-underscore-dangle -- the only place the context of an application is found at */
    if (form) return drawAt(work, form, nuxtApp.vueApp._context)
    let stop: (() => void) | undefined
    void nuxtApp.runWithContext(() => {
      stop = drawNotice(work)
    })
    return () => stop?.()
  }
