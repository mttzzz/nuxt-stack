import { signInRedirect } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtRouteMiddleware(async (to) => {
  const target = await signInRedirect(to)
  if (target !== undefined) return navigateTo(...target)
  if (import.meta.server) return
  /* A middleware that waits: the page key has time to change before the navigation to the home page is over.
     It waits for less time than the export takes to respond: the home page chunk must start loading while the
     endpoint has not responded yet. */
  if (to.path === '/' && localStorage.getItem('homeSlow')) {
    Object.assign(window, { isHomeWaiting: true })
    await new Promise((resolve) => {
      setTimeout(resolve, 300)
    })
  }
  /* Abort and failures happen once each: after that the home page is reachable. */
  if (to.path === '/' && localStorage.getItem('homeClosed')) {
    localStorage.removeItem('homeClosed')
    return abortNavigation()
  }
  /* The start page leads to a section: a permission refusal also leads to the start page, and
     the section can be closed. */
  if (to.path === '/start') return navigateTo('/reports')
  if (to.path === '/old-partner') return navigateTo('/partners/p1')
})
