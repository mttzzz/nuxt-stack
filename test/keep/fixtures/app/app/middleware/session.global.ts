import { waitForSession } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtRouteMiddleware(async (to) => {
  if (to.path !== '/public') await waitForSession({ required: false })
})
