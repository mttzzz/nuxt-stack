import { signInRedirect } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtRouteMiddleware(async (to) => {
  const target = await signInRedirect(to)
  if (target !== undefined) return navigateTo(...target)
  if (import.meta.server) return
  if (to.path === '/' && localStorage.getItem('homeClosed')) return abortNavigation()
  /* Стартовая страница ведёт в раздел: на неё же ведёт и отказ в праве, а раздел бывает закрыт. */
  if (to.path === '/start') return navigateTo('/reports')
  if (to.path === '/old-partner') return navigateTo('/partners/p1')
})
