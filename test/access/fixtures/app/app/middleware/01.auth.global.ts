import { waitForSession } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtRouteMiddleware(async (to) => {
  /* Сессию знает только браузер: он прогонит middleware ещё раз, при гидратации. */
  if (import.meta.server) return
  const isOpen = to.path === '/sign-in'
  const signedIn = await waitForSession({ required: !isOpen })
  if (isOpen && signedIn) return navigateTo('/')
  if (!isOpen && !signedIn) return navigateTo('/sign-in')
  /* Стартовая страница ведёт в раздел: на неё же ведёт и отказ в праве, а раздел бывает закрыт. */
  if (to.path === '/start') return navigateTo('/reports')
  if (to.path === '/old-partner') return navigateTo('/partners/p1')
})
