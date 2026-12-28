import { defineHandler, readBody } from 'nitro/h3'

import { sessions } from '../utils/sessions'

export default defineHandler(async (event) => {
  const { person } = (await readBody<{ person: string }>(event))!
  await sessions.endUser(person)
  return { ok: true }
})
