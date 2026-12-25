export default defineNuxtRouteMiddleware((to) => {
  to.meta.seen = 'middleware настроек'
})
