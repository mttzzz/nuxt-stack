import { defineReadiness } from '@mttzzz/nuxt-stack/server/readiness'

let asked = 0

/* The database answers on the second try and is down again from the third: a barrier once passed no longer asks it. */
export default defineReadiness({
  db: async () => {
    asked += 1
    if (asked !== 2) throw new Error('нет соединения')
  },
  jobs: () => 'off',
})
