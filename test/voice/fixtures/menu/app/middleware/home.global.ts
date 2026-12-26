/* A portal with `?redirect` checks something before every page, as a session is checked. With `?redirect=middleware` it sends the bare `/` on. */
export default defineNuxtRouteMiddleware(async (to, from) => {
  if (to.query.redirect === undefined && from.query.redirect === undefined) return undefined
  await new Promise((resolve) => setTimeout(resolve, 200))
  if (to.path === '/' && to.query.redirect === 'middleware' && to.query.voice === undefined)
    return navigateTo('/transactions')
  return undefined
})
