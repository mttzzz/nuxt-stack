import { expect, test } from 'bun:test'

import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { createAuthMiddleware } from 'better-auth/api'
import { admin, emailOTP } from 'better-auth/plugins'

import { refuseUnknownEmail } from '../../src/better-auth/index.ts'

/* A real Better Auth with sign-up closed: the refusal must reach the form, and no email may be sent. */

const ORIGIN = 'https://app.example.com'
const DAY = 24 * 60 * 60_000

const person = (id: string, ban: object = {}) => ({
  id,
  name: id,
  email: `${id}@example.com`,
  emailVerified: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  banned: false,
  ...ban,
})

function start({ isChecked = true } = {}) {
  const letters: string[] = []
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: 'test-secret-test-secret-test-secret-test',
    database: memoryAdapter({
      user: [
        person('anna'),
        person('forever', { banned: true, banExpires: null }),
        person('until', { banned: true, banExpires: new Date(Date.now() + DAY) }),
        person('served', { banned: true, banExpires: new Date(Date.now() - DAY) }),
      ],
      session: [],
      account: [],
      verification: [],
    }),
    rateLimit: { enabled: false },
    logger: { disabled: true },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (isChecked) await refuseUnknownEmail(context)
      }),
    },
    plugins: [
      admin(),
      emailOTP({
        disableSignUp: true,
        async sendVerificationOTP({ email }) {
          letters.push(email)
        },
      }),
    ],
  })
  return async (email: string, type = 'sign-in') => {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/email-otp/send-verification-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ email, type }),
      }),
    )
    return { status: response.status, body: await response.json(), letters: letters.splice(0) }
  }
}

test('адреса в портале нет: форме — отказ со словами, а не «Код отправлен»', async () => {
  expect(await start({ isChecked: false })('ana@example.com')).toEqual({
    status: 200,
    body: { success: true },
    letters: [],
  })
  expect(await start()('ana@example.com')).toEqual({
    status: 403,
    body: {
      code: 'EMAIL_NOT_ALLOWED',
      message: 'Этой почты нет в портале. Проверьте, нет ли опечатки, или попросите доступ у администратора',
    },
    letters: [],
  })
})

test('своему код уходит, как бы он ни набрал адрес', async () => {
  expect(await start()('Anna@Example.com')).toMatchObject({ status: 200, letters: ['anna@example.com'] })
})

test('заблокированному — сразу отказ, без письма; срок вышел — письмо', async () => {
  const ask = start()
  const refusal = { status: 403, body: { code: 'BANNED_USER', message: 'Пользователь деактивирован' }, letters: [] }
  expect(await ask('forever@example.com')).toEqual(refusal)
  expect(await ask('until@example.com')).toEqual(refusal)
  expect(await ask('served@example.com')).toMatchObject({ status: 200, letters: ['served@example.com'] })
})

test('запросы кода для другого не трогает', async () => {
  expect(await start()('ana@example.com', 'email-verification')).toMatchObject({ status: 200 })
})
