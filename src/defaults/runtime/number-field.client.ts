import { defineNuxtPlugin } from 'nuxt/app'

import { decimalVariants } from './decimal.ts'

/* Over a focused field the mouse wheel changes its number: the person was scrolling the form, and the amount
   shifted. We leave focus alone: on `blur` forms show errors and save. */
function onWheel(event: WheelEvent): void {
  const input = event.target
  if (!(input instanceof HTMLInputElement) || input !== document.activeElement) return
  /* `UInputNumber` changes the number with its own handler. */
  if (input.role === 'spinbutton') event.stopPropagation()
  if (input.type !== 'number' || input.readOnly) return
  /* A native field is changed by the browser itself, right after the handlers; on a `readonly` one it scrolls the page. */
  input.readOnly = true
  setTimeout(() => {
    input.readOnly = false
  })
}

const JUMPS: ReadonlySet<string> = new Set(['Home', 'End', 'PageUp', 'PageDown'])

/* In `UInputNumber`, Home and End set `min` and `max`, and the page keys shift the number by ten steps. A person was moving the caret, and
   the amount jumped to the limit: let the keys do what they do in any field. */
function onKeydown(event: KeyboardEvent): void {
  const input = event.target
  if (JUMPS.has(event.key) && input instanceof HTMLInputElement && input.role === 'spinbutton') event.stopPropagation()
}

let isAsking = false

/* In a locale with a decimal comma, `UInputNumber` silently rejects a dot and appends the following digits:
   `12.50` turned into 1250. Pasted text with a dot gets erased. Only the field itself knows its separator:
   we ask its own handler with a probe event. */
function onBeforeInput(event: InputEvent): void {
  const input = event.target
  if (isAsking || event.isComposing || !(input instanceof HTMLInputElement) || input.role !== 'spinbutton') return
  const text = event.data ?? event.dataTransfer?.getData('text/plain') ?? ''
  if (!/[\s.,]/u.test(text)) return
  const accepts = (data: string): boolean => {
    isAsking = true
    try {
      return input.dispatchEvent(new InputEvent('beforeinput', { data, inputType: 'insertText', cancelable: true }))
    } finally {
      isAsking = false
    }
  }
  if (accepts(text)) return
  const other = decimalVariants(text).find((variant) => accepts(variant))
  if (other === undefined) return
  event.preventDefault()
  event.stopImmediatePropagation()
  /* Deprecated, but there is no replacement: only it keeps Undo available to the person and sends `input`. */
  document.execCommand('insertText', false, other)
}

export default defineNuxtPlugin(() => {
  window.addEventListener('wheel', onWheel, { capture: true, passive: true })
  window.addEventListener('keydown', onKeydown, { capture: true })
  window.addEventListener('beforeinput', onBeforeInput, { capture: true })
})
