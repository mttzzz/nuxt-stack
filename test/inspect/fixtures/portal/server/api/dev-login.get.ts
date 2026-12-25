import { defineHandler, getQuery, setCookie } from 'nitro/h3'

/* Вход для тестов, как у проектов: `/api/dev-login?email=…`. */
export default defineHandler((event) => {
  const { email } = getQuery<{ email: string }>(event)
  setCookie(event, 'session', email, { path: '/' })
  return { ok: true }
})
