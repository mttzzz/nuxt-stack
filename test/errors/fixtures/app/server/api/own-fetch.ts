/* The build leaves an explicit import from ofetch untouched: it has its own GET retry. */
import { defineHandler, getRequestURL } from 'nitro/h3'
import { $fetch } from 'ofetch'

export default defineHandler(async (event) => {
  await $fetch(`${getRequestURL(event).origin}/api/fail?key=ofetch`).catch(() => {})
  return true
})
