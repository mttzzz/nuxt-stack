import { definePages } from '@mttzzz/nuxt-stack/test/inspect'

/* The stand here is the server that the package's test started; in a project it is `stack` from `test/stack.ts`. */
const stack = { host: process.env.STAND_URL!, assertReady: async () => {}, previewEnv: () => ({}) }

export default definePages({
  stack,
  signIn: (context, email) => context.request.get(`/api/dev-login?email=${email}`),
  roles: { админ: 'admin@example.com', менеджер: 'manager@example.com' },
  seed: async () => {
    /* A database connection that the seed did not close: the inspection must finish even with it. */
    setInterval(() => {}, 1_000)
  },
})
