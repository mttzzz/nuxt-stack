export default defineNuxtRouteMiddleware(async (to) => {
  const { client } = await $fetch<{ client?: string }>('/api/session')
  if (useRuntimeConfig().public.oneMoreStep) await $fetch('/api/settings')
  if (client === undefined && to.path !== '/auth/signin') return navigateTo('/auth/signin')
})
