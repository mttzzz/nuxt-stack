import { createError, defineHandler } from 'nuxt/server'

export default defineHandler(() => {
  throw createError({ status: 418, statusText: 'teapot' })
})
