import { defineNuxtPlugin } from 'nuxt/app'

import { HAS_LANGUAGES } from '../../words/index.ts'
import { decimalVariants, loneDecimal } from './decimal.ts'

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

/* In a language with a comma for thousands the field takes `2,5` for 25: it accepts the comma, so there is nothing to refuse. A separator of
   thousands that a person has typed is judged when the field reads the number: only then is it known how many digits follow. One the field has
   put itself is not judged: `1,234` without its last digit is 123. */
const typed = new WeakMap<EventTarget, string>()
const READS: ReadonlySet<string> = new Set(['Enter', 'ArrowUp', 'ArrowDown'])

function note(input: HTMLInputElement, text: string, accepts: (data: string) => boolean): void {
  const { value, selectionStart, selectionEnd } = input
  const next = value.slice(0, selectionStart ?? undefined) + text + value.slice(selectionEnd ?? undefined)
  const [separator, ...more] = next.match(/[.,]/gu) ?? []
  typed.delete(input)
  if (separator === undefined || more.length > 0) return
  /* Two in a row are taken only where they mean nothing; the other one must be for the fraction, or the field is for whole numbers. */
  const other = separator === ',' ? '.' : ','
  if (accepts(`0${separator}${separator}0`) && accepts(`0${other}0`)) typed.set(input, separator)
}

function settle(input: EventTarget | null): void {
  const separator = input === null ? undefined : typed.get(input)
  if (separator === undefined || !(input instanceof HTMLInputElement)) return
  typed.delete(input)
  input.value = loneDecimal(input.value, separator)
}

const JUMPS: ReadonlySet<string> = new Set(['Home', 'End', 'PageUp', 'PageDown'])

/* In `UInputNumber`, Home and End set `min` and `max`, and the page keys shift the number by ten steps. A person was moving the caret, and
   the amount jumped to the limit: let the keys do what they do in any field. */
function onKeydown(event: KeyboardEvent): void {
  const input = event.target
  if (HAS_LANGUAGES && READS.has(event.key) && !event.isComposing) settle(input)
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
  if (accepts(text)) {
    if (HAS_LANGUAGES) note(input, text, accepts)
    return
  }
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
  if (HAS_LANGUAGES) window.addEventListener('blur', ({ target }) => settle(target), { capture: true })
})
