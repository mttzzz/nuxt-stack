import { defineNuxtPlugin } from 'nuxt/app'

/* Над полем в фокусе колесо меняет в нём число: человек листал форму, а сумма сдвинулась. Фокус не трогаем: на `blur` формы показывают
   ошибки и сохраняют. */
export default defineNuxtPlugin(() => {
  window.addEventListener(
    'wheel',
    (event) => {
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
    },
    { capture: true, passive: true },
  )
})
