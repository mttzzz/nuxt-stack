import { defineHandler, readBody, setCookie } from 'nitro/h3'

export default defineHandler(async (event) => {
  const { email } = (await readBody<{ email: string }>(event))!
  setCookie(event, 'session', email, { path: '/' })
  return { ok: true }
})
