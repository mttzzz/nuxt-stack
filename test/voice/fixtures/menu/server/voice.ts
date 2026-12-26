import { defineAbility } from '@mttzzz/nuxt-stack/access'
import { defineVoice } from '@mttzzz/nuxt-stack/voice/server'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

/* Only switches the part on: the test answers `/api/voice` in the browser, and nothing reaches this one. */
export default defineVoice({
  db: drizzle({ client: postgres('postgres://nobody@127.0.0.1:1/none') }),
  people: () => Promise.resolve([]),
  answers: defineAbility(() => true, 'Отвечает команда'),
})
