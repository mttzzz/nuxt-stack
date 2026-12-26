import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { readBody } from 'nuxt/server'

import voice from '../voice'

export default defineAuthenticatedEventHandler(async (event) => {
  const { person } = (await readBody<{ person: string }>(event))!
  await voice.forget(person)
  return { ok: true }
})
