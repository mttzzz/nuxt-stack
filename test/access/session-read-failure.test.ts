import { expect, test } from 'bun:test'

import { DrizzleQueryError } from 'drizzle-orm/errors'

import { rethrowSessionReadFailure } from '../../src/better-auth/index.ts'

/* What comes out of `customSession` when reading the user failed. app.test.ts checks the response of the real Better Auth. */

function thrownFor(error: unknown): unknown {
  try {
    return rethrowSessionReadFailure(error)
  } catch (thrown) {
    return thrown
  }
}

test('ошибка в коде идёт дальше сама собой: за сбой базы она сойти не должна', () => {
  const bug = new TypeError("undefined is not an object (evaluating 'row.role')")
  expect(thrownFor(bug)).toBe(bug)
})

test('сбой базы — отказ 503, а причина остаётся в `cause`: по ней сбой отличат от ошибки в коде', () => {
  const outage = new DrizzleQueryError('select 1', [], new Error('connect ECONNREFUSED'))
  expect(thrownFor(outage)).toMatchObject({ statusCode: 503, body: { code: 'SESSION_UNAVAILABLE' }, cause: outage })
})
