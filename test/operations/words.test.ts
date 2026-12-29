import { afterAll, beforeAll, expect, mock, test } from 'bun:test'

import { HTTPError, mockEvent } from 'nitro/h3'

import { openOperationsDatabase, type OperationsTestDatabase } from './database.ts'

/* A server of a portal with languages: a refusal names its word, and a repeat gets that name too, or its tab hears the server's language. */
await mock.module('../../src/words/index.ts', () => ({
  HAS_LANGUAGES: true,
  language: 'en-US',
  nowSaid: (text: string) => text,
  saidRefusal: () => undefined,
  keptSaid: (say: () => string) => say(),
}))
const { createOwnError } = await import('../../src/errors/own.ts')
const { createOperations } = await import('../../src/operations/index.ts')

let database: OperationsTestDatabase
beforeAll(async () => {
  database = await openOperationsDatabase(184)
})
afterAll(() => database.close())

test('a repeat gets the word of the refusal and its values', async () => {
  const { runOnce } = createOperations({ db: database.db })
  const said = { word: 'UPLOAD_NOT_FOUND', values: { name: 'a.pdf' } }
  let runs = 0
  const attempt = async (): Promise<unknown> => {
    const event = mockEvent('http://localhost/api/files', { method: 'POST', headers: { 'idempotency-key': 'k1' } })
    try {
      return await runOnce(event, {
        userId: 'u1',
        run: async () => {
          runs += 1
          throw createOwnError({ statusCode: 422, code: 'UPLOAD_NOT_FOUND', message: 'It did not arrive', said })
        },
      })
    } catch (error) {
      return error instanceof HTTPError ? error.data : error
    }
  }
  const refused = { code: 'UPLOAD_NOT_FOUND', said }
  expect(await attempt()).toEqual(refused)
  expect(await attempt()).toEqual(refused)
  expect(runs).toBe(1)
})
