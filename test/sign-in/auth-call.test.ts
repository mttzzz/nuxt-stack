import { describe, expect, test } from 'bun:test'

import { authCall } from '../../src/sign-in/index.ts'
import { cut, refuse, startAuth } from './helpers/auth.ts'

const EMAIL = 'user@example.com'

describe('authCall', () => {
  test('успех — data, отказа нет', async () => {
    const { client } = startAuth()
    const result = await authCall((options) =>
      client.emailOtp.sendVerificationOtp({ email: EMAIL, type: 'sign-in' }, options),
    )
    expect(result).toEqual({ data: { success: true } })
  })

  test('отказ сервера — не успех: статус, код и тело; английские слова — не текст для человека', async () => {
    const { client } = startAuth()
    const result = await authCall(() => client.signIn.emailOtp({ email: EMAIL, otp: '000000' }))
    expect(result.data).toBeUndefined()
    expect(result.failure).toMatchObject({
      kind: 'rejected',
      status: 400,
      code: 'INVALID_OTP',
      data: { message: 'Invalid OTP' },
    })
    expect(result.failure?.text).toBeUndefined()
    expect(result.failure?.retryAfter).toBeUndefined()
  })

  test('русские слова сервера доходят до текста, тело без `code` и `message` — тоже отказ', async () => {
    const { client, server } = startAuth()
    server.fault = refuse(403, { code: 'EMAIL_CHANGED', message: 'Адрес сменён' })
    const moved = await authCall(() => client.signOut())
    expect(moved.failure).toMatchObject({ kind: 'forbidden', code: 'EMAIL_CHANGED', text: 'Адрес сменён' })

    server.fault = refuse(400, { error: 'invalid_signature' })
    const stale = await authCall(() => client.signOut())
    expect(stale.failure).toMatchObject({ kind: 'rejected', data: { error: 'invalid_signature' } })

    server.fault = refuse(502, '<html>bad gateway</html>')
    expect((await authCall(() => client.signOut())).failure).toMatchObject({ kind: 'unavailable', status: 502 })
  })

  test('клиент бросил — `network`, что бы он ни бросил; причина сохранена и ничего не брошено', async () => {
    const { client, server } = startAuth()
    server.fault = cut
    const { failure } = await authCall(() => client.signOut())
    expect(failure).toMatchObject({ kind: 'network' })
    expect(failure?.status).toBeUndefined()
    expect(failure?.cause).toEqual(new TypeError('оборвалось как угодно'))

    for (const thrown of [
      new DOMException('отменили', 'AbortError'),
      Object.assign(new Error('сбой'), { status: 429 }),
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- по очереди
      const answer = await authCall(async () => {
        throw thrown
      })
      expect(answer.failure).toMatchObject({ kind: 'network', cause: thrown })
      expect(answer.failure?.status).toBeUndefined()
    }
  })

  test('лимитер Better Auth: срок паузы — числом секунд из `X-Retry-After`', async () => {
    const { client } = startAuth({ rateLimit: true })
    const send = () =>
      authCall((options) => client.emailOtp.sendVerificationOtp({ email: EMAIL, type: 'sign-in' }, options))
    let answer = await send()
    for (let attempt = 0; attempt < 5 && answer.failure === undefined; attempt += 1) {
      // oxlint-disable-next-line no-await-in-loop -- до первого отказа
      answer = await send()
    }
    expect(answer.failure).toMatchObject({ status: 429 })
    expect(answer.failure?.retryAfter).toBeGreaterThan(0)
    expect(answer.failure?.retryAfter).toBeLessThanOrEqual(60)
  })

  test.each([
    ['86400', 86_400],
    ['Wed, 21 Oct 2026 07:28:00 GMT', undefined],
    ['0', undefined],
  ])('свой лимит: `Retry-After: %s` → %p', async (header, seconds) => {
    const { client, server } = startAuth()
    server.fault = refuse(429, { message: 'Слишком много кодов на этот адрес' }, { 'retry-after': header })
    const { failure } = await authCall((options) => client.signOut({ fetchOptions: options }))
    expect(failure?.retryAfter).toBe(seconds)
    expect(failure?.text).toBe('Слишком много кодов на этот адрес')
  })
})
