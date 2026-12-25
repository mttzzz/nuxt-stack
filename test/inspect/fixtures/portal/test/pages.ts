import { definePages } from '@mttzzz/nuxt-stack/test/inspect'

/* Стенд здесь — сервер, который поднял тест пакета; у проекта это `stack` из `test/stack.ts`. */
const stack = { host: process.env.STAND_URL!, assertReady: async () => {}, previewEnv: () => ({}) }

export default definePages({
  stack,
  signIn: (context, email) => context.request.get(`/api/dev-login?email=${email}`),
  roles: { админ: 'admin@example.com', менеджер: 'manager@example.com' },
  seed: async () => {
    /* Соединение с базой, которое посев не закрыл: осмотр обязан кончиться и с ним. */
    setInterval(() => {}, 1_000)
  },
})
