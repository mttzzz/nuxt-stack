import { defineNuxtPlugin } from 'nuxt/app'

import { decimalVariants } from './decimal.ts'

/* Над полем в фокусе колесо меняет в нём число: человек листал форму, а сумма сдвинулась. Фокус не трогаем: на `blur` формы показывают
   ошибки и сохраняют. */
function onWheel(event: WheelEvent): void {
  const input = event.target
  if (!(input instanceof HTMLInputElement) || input !== document.activeElement) return
  /* `UInputNumber` меняет число своим обработчиком. */
  if (input.role === 'spinbutton') event.stopPropagation()
  if (input.type !== 'number' || input.readOnly) return
  /* Родное поле — сам браузер, сразу после обработчиков; у `readonly` он листает страницу. */
  input.readOnly = true
  setTimeout(() => {
    input.readOnly = false
  })
}

const JUMPS: ReadonlySet<string> = new Set(['Home', 'End', 'PageUp', 'PageDown'])

/* В `UInputNumber` Home и End ставят `min` и `max`, а страничные клавиши сдвигают число на десять шагов. Человек двигал каретку, а сумма стала
   предельной: пусть клавиши делают то же, что в любом поле. */
function onKeydown(event: KeyboardEvent): void {
  const input = event.target
  if (JUMPS.has(event.key) && input instanceof HTMLInputElement && input.role === 'spinbutton') event.stopPropagation()
}

let isAsking = false

/* `UInputNumber` в локали с запятой молча отбивает точку, а следующие цифры дописывает: из `12.50` выходило 1250. Вставленное с точкой он
   стирает. Какой разделитель у поля, знает только оно само: спрашиваем его же обработчик пробным событием. */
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
  /* Устарел, но замены нет: только он оставляет человеку «Отменить» и шлёт `input`. */
  document.execCommand('insertText', false, other)
}

export default defineNuxtPlugin(() => {
  window.addEventListener('wheel', onWheel, { capture: true, passive: true })
  window.addEventListener('keydown', onKeydown, { capture: true })
  window.addEventListener('beforeinput', onBeforeInput, { capture: true })
})
