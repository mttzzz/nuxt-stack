import { defineReadiness } from '@mttzzz/nuxt-stack/server/readiness'

let asked = 0

/* База отвечает со второго раза, а с третьего снова лежит: пройденный барьер её больше не спрашивает. */
export default defineReadiness({
  db: async () => {
    asked += 1
    if (asked !== 2) throw new Error('нет соединения')
  },
  jobs: () => 'off',
})
