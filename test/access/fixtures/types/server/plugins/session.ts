import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'
import { betterAuth } from 'better-auth'
import { admin, customSession } from 'better-auth/plugins'

const auth = betterAuth({
  plugins: [
    admin(),
    /* Удалённый пользователь: сессия ещё есть, строки уже нет. */
    customSession(async ({ session, user }) => ({
      user: user.name === '' ? { permissions: [] } : { ...user, permissions: ['viewUsers'], adminFor: [] },
      session: { ...session },
    })),
  ],
})

export default defineSessionPlugin({
  read: (headers) => auth.api.getSession({ headers, returnHeaders: true }),
  isBanned: (user) => user.name === 'banned',
  onReadFailure: ({ path, cause, suppressed, database }) => {
    process.stderr.write(`${path ?? 'сокет'} ${String(cause)} ${suppressed.toFixed()} ${String(database)}`)
  },
})

/* Без `returnHeaders` продлённая cookie терялась бы. */
// @ts-expect-error -- ответ без заголовков
export const withoutHeaders = defineSessionPlugin({ read: (headers) => auth.api.getSession({ headers }) })
