/* Puts the word at a form the project has drawn: inside, above the first field; above a form whose fields stand in one row. Without a form it is a
   notice. An application of its own would not have the settings of the portal, so it is a root of the same one. */

import { useNuxtApp } from 'nuxt/app'
import { type AppContext, h, render } from 'vue'

import type { Late } from '../keepers.ts'
import KeptNote from '../note.vue'
import type { KeptWork } from '../types.ts'
import { drawNotice } from './notice.ts'

export { drawLeft } from './notice.ts'

/* Where the form itself leaves less between its fields. */
const GAP = 8

/* A form may have no edges of its own: its fields have them, or the box around it is bare. */
function insetOf(form: HTMLElement, place: HTMLElement): { left: number; top: number } {
  const { left, top } = place.getBoundingClientRect()
  const fields = form.querySelectorAll('label, input:not([type="hidden"]), textarea, [contenteditable="true"], button')
  const field = Array.from(fields).find((one) => !place.contains(one))
  const inner = (field?.getBoundingClientRect().left ?? left) - left
  let box: HTMLElement | null = form
  while (
    box &&
    box !== document.body &&
    getComputedStyle(box).overflowY === 'visible' &&
    getComputedStyle(box).borderTopWidth === '0px'
  ) {
    box = box.parentElement
  }
  const edge = (box ?? form).getBoundingClientRect()
  return {
    left: inner > 0 && inner < edge.width / 4 ? inner : left - edge.left < GAP ? GAP : 0,
    top: top - edge.top < GAP ? GAP : 0,
  }
}

function isRow(element: Element | null): boolean {
  if (!element) return false
  const { display, flexDirection } = getComputedStyle(element)
  return display.endsWith('flex') && flexDirection.startsWith('row')
}

function drawAt(work: KeptWork, form: HTMLElement, context: AppContext): () => void {
  const place = document.createElement('div')
  /* Empty, it takes no room between the fields. */
  place.style.position = 'absolute'
  place.style.gridColumn = '1 / -1'
  if (isRow(form)) {
    /* Above the whole row, whatever else stands in it. */
    let row: Element = form
    while (isRow(row.parentElement)) row = row.parentElement!
    row.before(place)
  } else form.prepend(place)
  const note = h(KeptNote, { of: work })
  note.appContext = context
  render(note, place)
  /* The line comes a moment after its place. */
  const space = (): void => {
    const isEmpty = place.textContent === ''
    place.style.position = isEmpty ? 'absolute' : ''
    if (isEmpty) place.style.padding = ''
    else if (place.style.padding === '') {
      const inset = insetOf(form, place)
      place.style.padding = `${String(inset.top)}px ${String(inset.left)}px 0`
    }
    const next = place.nextElementSibling
    const isNarrow = next !== null && next.getBoundingClientRect().top - place.getBoundingClientRect().bottom < GAP
    if (place.offsetHeight > 0 && isNarrow) place.style.marginBottom = '0.75rem'
    else if (place.offsetHeight === 0) place.style.marginBottom = ''
  }
  /* Not a `ResizeObserver`: what it changes here would come back to it as an error of the page. */
  const changes = new MutationObserver(space)
  changes.observe(place, { childList: true, subtree: true, characterData: true })
  return () => {
    changes.disconnect()
    render(null, place)
    place.remove()
  }
}

export function draw(work: KeptWork, late: Late, form?: HTMLElement): () => void {
  /* oxlint-disable-next-line no-underscore-dangle -- the only place the context of an application is found at */
  return form ? drawAt(work, form, useNuxtApp().vueApp._context) : drawNotice(work, late)
}
