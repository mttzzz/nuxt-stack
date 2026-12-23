import { defineHandler } from 'nuxt/server'

export default defineHandler(() => {
  throw new TypeError('ручка упала')
})
