export default defineNuxtRouteMiddleware(async (to) => {
  const user = useState<string | null | undefined>('user')
  user.value ??= (await $fetch('/api/auth/get-session')).email
  if (user.value === null && to.path !== '/auth/signin') return navigateTo('/auth/signin')
  if (user.value !== null && to.path === '/auth/signin') return navigateTo('/')
})
