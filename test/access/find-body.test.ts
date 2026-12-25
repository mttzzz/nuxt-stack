import { describe, expect, test } from 'bun:test'

import { defineHandler, H3, readValidatedBody } from 'nitro/h3'
import { z } from 'zod'

import { type Answer, findBody, knownFilters, optionalFields } from '../../src/test/access/body.ts'

/* Тело подбирается по отказам настоящей схемы, в том виде, в каком их отдаёт сервер. */

function serverOf(schema: z.ZodType): (body: unknown) => Promise<Answer> {
  const app = new H3({ silent: true }).post(
    '/',
    defineHandler(async (event) => ({ body: await readValidatedBody(event, schema) })),
  )
  return async (body) => {
    const response = await app.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const text = await response.text()
    return { status: response.status, text, json: JSON.parse(text) }
  }
}
const learn = (schema: z.ZodType, names: readonly string[] = [], start: unknown = {}) =>
  findBody(serverOf(schema), (field) => (field.startsWith('client') ? ['c-1', 7, ['c-1'], [7]] : []), names, start)

const line = z.object({ title: z.string().min(1), amount: z.int().positive() })

describe('годное тело находится само', () => {
  test.each<[string, z.ZodType, unknown]>([
    ['ничего не нужно', z.object({ name: z.string().optional() }), {}],
    ['строка, почта и адрес', z.object({ name: z.string().min(1), email: z.email(), url: z.url() }), expect.anything()],
    ['день, момент и uuid', z.object({ day: z.iso.date(), at: z.iso.datetime(), key: z.uuid() }), expect.anything()],
    [
      'числа и галка',
      z.object({ size: z.int().positive(), sum: z.number().min(500), isOn: z.boolean() }),
      expect.anything(),
    ],
    ['одно из', z.object({ role: z.enum(['user', 'admin']), kind: z.literal('new') }), { role: 'user', kind: 'new' }],
    ['вложенное и список', z.object({ order: z.object({ lines: z.array(line).min(1) }) }), expect.anything()],
    ['список в корне', z.array(line).min(1), expect.anything()],
    ['союз', z.object({ value: z.union([z.number(), z.array(z.string())]) }), expect.anything()],
    ['запись', z.object({ order: z.record(z.string(), z.number()) }), { order: {} }],
    [
      'пустое не годится',
      z.object({ code: z.string().length(2), number: z.string().regex(/^\d{9}$/u) }),
      expect.anything(),
    ],
    ['описанная запись', z.object({ clientId: z.string() }), { clientId: 'c-1' }],
    [
      'она же числом и списком',
      z.object({ clientId: z.number(), clientIds: z.array(z.string()) }),
      { clientId: 7, clientIds: ['c-1'] },
    ],
  ])('%s', async (_name, schema, expected) => {
    const { body, answer } = await learn(schema)
    expect(answer).toMatchObject({ status: 200 })
    expect(body).toEqual(expected)
  })

  test('данное проектом остаётся, дополняется только недостающее', async () => {
    const schema = z.object({ name: z.string(), size: z.number() })
    expect((await learn(schema, [], { name: 'Своё' })).body).toEqual({ name: 'Своё', size: 1 })
  })

  test('«передайте хотя бы одно поле»: берёт первое, которое схема знает', async () => {
    const schema = z
      .object({ title: z.string(), note: z.string() })
      .partial()
      .refine((data) => Object.keys(data).length > 0, 'Нечего менять')
    expect((await learn(schema, ['strange', 'title', 'note'])).body).toEqual({ title: 'Проба' })
  })

  test('свой конверт отказа: `issues` глубже, чем у readValidatedBody', async () => {
    const send = (body: unknown): Promise<Answer> => {
      const { error } = z.object({ name: z.string() }).safeParse(body)
      const json = error ? { data: { code: 'VALIDATION_ERROR', details: { issues: error.issues } } } : {}
      return Promise.resolve({ status: error ? 422 : 200, text: '', json })
    }
    expect(await findBody(send, () => [], [], {})).toMatchObject({ body: { name: 'Проба' }, answer: { status: 200 } })
  })
})

test('не подобралось — отдаёт последний отказ, а не ходит кругами', async () => {
  const schema = z.object({ code: z.string().regex(/^[А-Я]{3}-\d+$/u, 'Код вида АБВ-1') })
  const { answer } = await learn(schema)
  expect(answer.status).toBe(400)
  expect(answer.text).toContain('Код вида АБВ-1')
})

describe('поля, которых в теле нет, а схема их знает', () => {
  const NAMES = ['name', 'clientId', 'clientIds', 'price', 'renameFiles', 'strange']
  const fields = {
    name: z.string(),
    clientId: z.string().nullable().optional(),
    clientIds: z.array(z.string()).optional(),
    price: z.number().optional(),
    renameFiles: z.boolean().optional(),
  }

  test.each<[string, z.ZodType]>([
    ['обычная схема', z.object(fields)],
    ['строгая', z.strictObject(fields)],
  ])('%s', async (_name, schema) => {
    expect(await optionalFields(serverOf(schema), { name: 'Проба' }, NAMES)).toEqual([
      { path: ['clientId'], value: '' },
      { path: ['clientIds'], value: [] },
      { path: ['price'], value: 0 },
    ])
  })
})

describe('параметры чтения, которые ручка знает', () => {
  const filters = ['clientId', 'userId', 'branchId'].map((name) => ({ path: [name], value: 'nowhere' }))
  const known = async (read: (query: object) => { status?: number; list?: unknown }, query = {}): Promise<unknown> => {
    const send = (body: unknown): Promise<Answer> => {
      const { status = 200, list } = read(body as object)
      return Promise.resolve({ status, text: JSON.stringify(list ?? 'отказ'), json: undefined })
    }
    const found = await knownFilters(send, query, await send(query), filters)
    return found.map(({ path }) => path[0])
  }

  test('знакомый меняет ответ, незнакомый — нет', async () => {
    expect(await known((query) => ({ list: 'userId' in query ? [] : [1] }))).toEqual(['userId'])
  })
  test('строгая схема на незнакомый отвечает отказом', async () => {
    const read = (query: object) =>
      'clientId' in query || 'branchId' in query ? { status: 400 } : { list: 'userId' in query ? [] : [1] }
    expect(await known(read)).toEqual(['userId'])
  })
  test('названный проектом в запросе уже есть', async () => {
    expect(await known((query) => ({ list: Object.values(query) }), { userId: 'u-own' })).toEqual([
      'clientId',
      'branchId',
    ])
  })
  test('те же строки в другом порядке — тот же ответ', async () => {
    let turn = 0
    expect(await known(() => ({ list: (turn += 1) % 2 ? [{ id: 1 }, { id: 2 }] : [{ id: 2 }, { id: 1 }] }))).toEqual([])
  })
  test('ответ каждый раз новый — сравнивать не с чем', async () => {
    expect(await known(() => ({ list: crypto.randomUUID() }))).toEqual([])
  })
})
