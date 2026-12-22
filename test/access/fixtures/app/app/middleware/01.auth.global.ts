import { signInRedirect } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtRouteMiddleware(async (to) => {
  const target = await signInRedirect(to)
  if (target !== undefined) return navigateTo(...target)
  if (import.meta.server) return
  /* Middleware, которое ждёт: ключ страницы успевает смениться, пока переход на главную не кончен. Ждёт меньше, чем отвечает выгрузка:
     чанк главной должен начать грузиться, пока ответа ручки нет. */
  if (to.path === '/' && localStorage.getItem('homeSlow')) {
    Object.assign(window, { isHomeWaiting: true })
    await new Promise((resolve) => {
      setTimeout(resolve, 300)
    })
  }
  /* Отмена и падения — по разу: потом на главную можно. */
  if (to.path === '/' && localStorage.getItem('homeClosed')) {
    localStorage.removeItem('homeClosed')
    return abortNavigation()
  }
  /* Стартовая страница ведёт в раздел: на неё же ведёт и отказ в праве, а раздел бывает закрыт. */
  if (to.path === '/start') return navigateTo('/reports')
  if (to.path === '/old-partner') return navigateTo('/partners/p1')
})
