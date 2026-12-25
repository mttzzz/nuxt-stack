import { defineHandler, getQuery, setCookie } from 'nitro/h3'

/* Sign-in for tests, as the projects have it: `/api/dev-login?email=…`. */
export default defineHandler((event) => {
  const { email } = getQuery<{ email: string }>(event)
  setCookie(event, 'session', email, { path: '/' })
  return { ok: true }
})
