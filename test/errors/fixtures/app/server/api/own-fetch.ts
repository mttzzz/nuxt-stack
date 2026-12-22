/* Явный импорт из ofetch сборка не трогает: у него свой повтор GET. */
import { defineHandler, getRequestURL } from 'nitro/h3'
import { $fetch } from 'ofetch'

export default defineHandler(async (event) => {
  await $fetch(`${getRequestURL(event).origin}/api/fail?key=ofetch`).catch(() => {})
  return true
})
