import { expect, test } from 'bun:test'

import { H3 } from 'nitro/h3'

import { defineAbility } from '../../src/access/index.ts'
import { defineAuthenticatedEventHandler, defineProtectedEventHandler } from '../../src/access/server/index.ts'

/* A separate file: there is one registration per process. */
test.each([
  [
    'defineProtectedEventHandler',
    defineProtectedEventHandler(
      defineAbility(() => true),
      () => 'открыто',
    ),
  ],
  ['defineAuthenticatedEventHandler', defineAuthenticatedEventHandler(() => 'открыто')],
])('чтение сессии не зарегистрировано — 500, а не пропуск: %s', async (_name, handler) => {
  const errors: unknown[] = []
  const app = new H3({ silent: true, onError: (error) => void errors.push(error.cause) }).get('/', handler)

  expect((await app.fetch(new Request('http://app.example.com/'))).status).toBe(500)
  expect(String(errors[0])).toContain('нужен плагин Nitro с defineSessionPlugin')
})
