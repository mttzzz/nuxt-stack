import { describe, expect, test } from 'bun:test'

import { defineHandler, H3, HTTPError } from 'nitro/h3'

import { isFields } from '../../src/errors/fields.ts'
import {
  assertNotStale,
  badRequestAppError,
  conflictAppError,
  createAppError,
  forbiddenAppError,
  internalAppError,
  notFoundAppError,
  unauthorizedAppError,
  validationAppError,
} from '../../src/errors/server.ts'

/* Bare `bun test`, without Nuxt: the response is built by the real h3 from `nitro`, as with the `nitro/h3` wrappers. */
async function answer(error: HTTPError) {
  const app = new H3().all(
    '/',
    defineHandler(() => {
      throw error
    }),
  )
  const response = await app.request('/')
  const body: object = await response.json()
  return { status: response.status, headers: response.headers, body }
}

describe('createAppError', () => {
  test('тело — статус, текст и data с кодом, подробностями и causeId', async () => {
    const { status, body } = await answer(
      createAppError({
        statusCode: 409,
        message: 'Запись изменили',
        code: 'STALE_RECORD',
        details: { version: 3 },
        causeId: 'abc',
        cause: new Error('внутреннее'),
      }),
    )
    expect(status).toBe(409)
    expect(body).toEqual({
      status: 409,
      statusCode: 409,
      message: 'Запись изменили',
      data: { code: 'STALE_RECORD', details: { version: 3 }, causeId: 'abc' },
    })
  })

  test('код не выдумывается по статусу, пустой data нет', async () => {
    const { body } = await answer(createAppError({ statusCode: 402, message: 'Пополните баланс' }))
    expect(body).toEqual({ status: 402, statusCode: 402, message: 'Пополните баланс' })
  })

  test('причина — та самая ошибка; без причины cause пуст', () => {
    const original = new Error('драйвер')
    expect(createAppError({ statusCode: 500, message: 'Сбой', cause: original }).cause).toBe(original)
    expect(createAppError({ statusCode: 500, message: 'Сбой' }).cause).toBeUndefined()
  })

  test('поля чужой ошибки не уезжают в ответ', async () => {
    const upstream = Object.assign(new Error('ключ отозван'), {
      headers: new Headers({ 'set-cookie': 'upstream=1', 'x-upstream': 'secret' }),
      statusText: 'Upstream says no',
      unhandled: true,
      data: { token: 'secret' },
    })
    const { headers, body } = await answer(
      createAppError({ statusCode: 502, message: 'Сервис не ответил', cause: upstream }),
    )
    expect(body).toEqual({ status: 502, statusCode: 502, message: 'Сервис не ответил' })
    expect(headers.get('set-cookie')).toBeNull()
    expect(headers.get('x-upstream')).toBeNull()
  })

  test('это HTTPError: обёртки и Sentry считают отказ намеренным', () => {
    const error = createAppError({ statusCode: 404, message: 'Нет', fatal: true })
    expect(HTTPError.isError(error)).toBe(true)
    expect(error.statusCode).toBe(404)
    expect(error).toMatchObject({ fatal: true })
  })
})

describe('семейство', () => {
  test.each([
    [badRequestAppError('Плохо'), 400, 'BAD_REQUEST', 'Плохо'],
    [unauthorizedAppError(), 401, 'UNAUTHORIZED', 'Требуется авторизация'],
    [forbiddenAppError(), 403, 'FORBIDDEN', 'Недостаточно прав для выполнения операции'],
    [notFoundAppError('Нет такой'), 404, 'NOT_FOUND', 'Нет такой'],
    [conflictAppError('Уже есть'), 409, 'CONFLICT', 'Уже есть'],
    [validationAppError(), 422, 'VALIDATION_ERROR', 'Ошибка валидации'],
  ] as const)('%# — статус, код и текст', (error, status, code, message) => {
    expect(error).toMatchObject({ status, message, data: { code } })
  })

  test('свой код, подробности и причина поверх умолчаний', () => {
    const cause = new Error('x')
    const error = badRequestAppError('Плохо', { code: 'BAD_PERIOD', details: { from: 1 }, cause })
    expect(error.data).toEqual({ code: 'BAD_PERIOD', details: { from: 1 } })
    expect(error.cause).toBe(cause)
  })

  test('internalAppError пишет в журнал под тем же causeId и сохраняет причину', () => {
    const lines: unknown[][] = []
    const original = new Error('упало')
    const error = internalAppError({ error: (...line: unknown[]) => lines.push(line) }, original)
    const { causeId } = isFields(error.data) ? error.data : {}
    expect(causeId).toMatch(/^[0-9a-f-]{36}$/u)
    expect(lines).toEqual([[`Unexpected application error [${String(causeId)}]`, original]])
    expect(error).toMatchObject({
      status: 500,
      message: 'Произошла внутренняя ошибка. Попробуйте позже.',
      data: { code: 'INTERNAL_ERROR', causeId },
    })
    expect(error.cause).toBe(original)
  })
})

describe('assertNotStale', () => {
  const saved = new Date('2026-03-01T10:00:00.123Z')

  test.each([
    ['та же дата строкой', saved, saved.toISOString()],
    ['тело без updatedAt: переключатель в таблице', saved, undefined],
    ['у записи даты нет', null, saved.toISOString()],
  ])('пропускает: %s', (_name, current, expected) => {
    expect(() => assertNotStale(current, expected)).not.toThrow()
  })

  test.each([
    ['запись новее', new Date(saved.getTime() + 1)],
    ['запись старше: её вернули из копии', new Date(saved.getTime() - 1)],
  ])('409 STALE_RECORD: %s', (_name, current) => {
    let refusal: unknown
    try {
      assertNotStale(current, saved.toISOString())
    } catch (error) {
      refusal = error
    }
    expect(refusal).toMatchObject({ status: 409, data: { code: 'STALE_RECORD' } })
  })
})
