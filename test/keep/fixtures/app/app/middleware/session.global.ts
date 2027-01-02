import { waitForSession } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtRouteMiddleware(async (to) => {
  if (!['/public', '/early'].includes(to.path)) await waitForSession({ required: false })
})
