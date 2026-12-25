import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { createError, defineHandler, H3, HTTPError, readValidatedBody } from 'nitro/h3'
import { ofetch } from 'ofetch'
import { z } from 'zod'

import {
  createFailureText,
  describeFailure,
  type Failure,
  isOutage,
  MalformedResponseError,
  NETWORK_ERROR_MESSAGES,
  timeoutSignal,
} from '../../src/errors/index.ts'
import { createAppError } from '../../src/errors/server.ts'
import { type FaultServer, startFaultServer } from './helpers/fault-server.ts'
import { refused, unanswered } from './helpers/fetch-errors.ts'

const failureText = createFailureText()
const say = (error: unknown, isWrite?: boolean) =>
  failureText(error, { fallback: 'Не получилось', ...(isWrite !== undefined && { isWrite }) })

const UNKNOWN = 'Связь оборвалась. Неизвестно, выполнилось ли действие: проверьте, прежде чем повторять'

describe('отказ с ответом', () => {
  test.each([
    [400, 'rejected', 'Не получилось'],
    [401, 'unauthorized', 'Сессия кончилась, войдите заново'],
    [403, 'forbidden', 'Не получилось'],
    [404, 'rejected', 'Не получилось'],
    [429, 'rejected', 'Не получилось'],
    [500, 'server', 'Не получилось'],
    [501, 'server', 'Не получилось'],
    [502, 'unavailable', 'Сервис недоступен, попробуйте через минуту'],
    [503, 'unavailable', 'Сервис недоступен, попробуйте через минуту'],
    [504, 'unavailable', 'Сервис недоступен, попробуйте через минуту'],
  ] as const)('%i без своего текста — %s', (status, kind, shown) => {
    const error = refused(status, '<html><body>Gateway error</body></html>')
    expect(describeFailure(error)).toMatchObject({ kind, status, data: '<html><body>Gateway error</body></html>' })
    expect(say(error)).toBe(shown)
  })

  test('текст по-русски показан без метки: прямой createError проекта', () => {
    expect(say(refused(409, { message: 'Заявка уже отправлена' }))).toBe('Заявка уже отправлена')
  })

  test('английский текст показан только с меткой data.code', () => {
    expect(say(refused(400, { message: 'Invalid cursor' }))).toBe('Не получилось')
    expect(say(refused(400, { message: 'Invalid cursor', data: { code: 'BAD_REQUEST' } }))).toBe('Invalid cursor')
  })

  test('code верхнего уровня не метка: Better Auth отвечает по-английски', () => {
    const error = refused(400, { code: 'INVALID_OTP', message: 'Invalid OTP' }, 'POST')
    expect(describeFailure(error)).toMatchObject({ code: 'INVALID_OTP', isOutcomeUnknown: false })
    expect(describeFailure(error).text).toBeUndefined()
    expect(say(error)).toBe('Не получилось')
  })

  test('Server Error необработанного 500 не показан', () => {
    expect(say(refused(500, { status: 500, message: 'Server Error', unhandled: true }))).toBe('Не получилось')
  })

  test('подсказка поля из data.issues вместо Validation failed', () => {
    const error = refused(400, {
      status: 400,
      message: 'Validation failed',
      data: { issues: [{ message: 'Required' }, { message: 'Укажите почту' }] },
    })
    expect(describeFailure(error).text).toBe('Укажите почту')
    expect(say(error)).toBe('Укажите почту')
  })

  test('код и подробности своего сервера лежат в data тела', () => {
    const body = { message: 'Запись изменили', data: { code: 'STALE_RECORD', details: { version: 3 } } }
    expect(describeFailure(refused(409, body))).toMatchObject({
      code: 'STALE_RECORD',
      details: { version: 3 },
      data: body,
      text: 'Запись изменили',
    })
  })

  test('отказ, брошенный в том же процессе, разбирается как приехавший с сервера', () => {
    const error = createAppError({ statusCode: 409, message: 'Busy', code: 'BUSY', details: { action: 'x' } })
    expect(describeFailure(error)).toMatchObject({
      kind: 'rejected',
      status: 409,
      code: 'BUSY',
      details: { action: 'x' },
      text: 'Busy',
    })
    expect(describeFailure(createError({ status: 400, message: 'Bad Request' })).text).toBeUndefined()

    /* The Nuxt app's `createError` returns a plain `Error` with the same fields. */
    const ofApp = Object.assign(new Error('Занято'), { status: 409, data: { code: 'BUSY', details: { action: 'x' } } })
    expect(describeFailure(ofApp)).toMatchObject({
      status: 409,
      code: 'BUSY',
      details: { action: 'x' },
      text: 'Занято',
    })
  })

  test('обёртка h3 над непойманной ошибкой слов человеку не несёт', () => {
    const error = Object.assign(new HTTPError({ message: 'Сбой чужого API', data: { code: 'X' } }), { unhandled: true })
    expect(describeFailure(error).text).toBeUndefined()
  })

  test('тело без message доступно: по нему отличают свой 401', () => {
    expect(describeFailure(refused(401, { error: 'invalid_signature' })).data).toEqual({ error: 'invalid_signature' })
  })
})

/* Real h3 builds the bodies from a real zod error: with a validation function, all issues end up in `message` as a JSON string. */
async function zodRefusal(schema: z.ZodType) {
  const app = new H3().post(
    '/',
    defineHandler((event) => readValidatedBody(event, (body) => schema.parse(body))),
  )
  const response = await app.request('/', { method: 'POST', body: '{}' })
  const body: { message: string; data: object } = await response.json()
  expect(body.message).toStartWith('[')
  return body
}

describe('отказ проверки zod', () => {
  const russian = z.object({ name: z.string('Required'), email: z.string('Укажите почту') })

  test('первая русская подсказка, а не JSON', async () => {
    const body = await zodRefusal(russian)
    expect(say(refused(400, body, 'POST'))).toBe('Укажите почту')
  })

  test('список только в message — подсказка из него', async () => {
    const { message } = await zodRefusal(russian)
    expect(say(refused(400, { status: 400, message }))).toBe('Укажите почту')
  })

  test('русских подсказок нет — fallback, хотя кириллица в JSON есть', async () => {
    const body = await zodRefusal(z.object({ город: z.string('Required') }))
    expect(body.message).toContain('город')
    expect(describeFailure(refused(400, body)).text).toBeUndefined()
    expect(say(refused(400, body))).toBe('Не получилось')
  })

  test('метка data.code сильнее: такой текст сервер послал нарочно', () => {
    const message = '["строка 3: нет ИНН"]'
    expect(say(refused(400, { message, data: { code: 'IMPORT_FAILED' } }))).toBe(message)
  })

  test('русский текст в квадратных скобках — не список', () => {
    expect(say(refused(409, { message: '[1С] Заявка не принята' }))).toBe('[1С] Заявка не принята')
  })
})

describe('запись без ответа и с чужим ответом', () => {
  test.each(['POST', 'PATCH', 'PUT', 'DELETE', 'GET'])('обрыв: исход неизвестен только у POST (%s)', (method) => {
    const error = unanswered(new TypeError('Failed to fetch'), { method })
    expect(describeFailure(error).isOutcomeUnknown).toBe(method === 'POST')
    expect(say(error)).toBe(method === 'POST' ? UNKNOWN : 'Нет связи, попробуйте ещё раз')
  })

  test('чужой 502–504 у POST — исход неизвестен, свой с текстом — известен', () => {
    const foreign = refused(502, '<html>Bad gateway</html>', 'POST')
    expect(describeFailure(foreign).isOutcomeUnknown).toBe(true)
    expect(say(foreign)).toBe(UNKNOWN)

    const own = refused(502, { message: 'Банк не принял платёж', data: { code: 'UPSTREAM' } }, 'POST')
    expect(describeFailure(own)).toMatchObject({ kind: 'unavailable', isOutcomeUnknown: false })
    expect(say(own)).toBe('Банк не принял платёж')
  })

  test('отказ с ответом приложения не делает исход неизвестным', () => {
    expect(describeFailure(refused(500, 'boom', 'POST')).isOutcomeUnknown).toBe(false)
  })

  test('isWrite переспрашивает: голый обрыв тела — запись, POST на чтение — нет', () => {
    const bare = new TypeError('Load failed')
    expect(say(bare)).toBe('Нет связи, попробуйте ещё раз')
    expect(say(bare, true)).toBe(UNKNOWN)
    expect(say(unanswered(new TypeError('Load failed'), { method: 'POST' }), false)).toBe(
      'Нет связи, попробуйте ещё раз',
    )
    /* A server refusal of a write does not become unknown. */
    expect(say(refused(409, { message: 'Уже есть' }, 'POST'), true)).toBe('Уже есть')
  })
})

/* WebKit uses this name for both a cancellation and an expired deadline. */
const webkitAbort = () => new DOMException('Fetch is aborted', 'AbortError')
const firefoxAbort = () => new DOMException('The operation was aborted.', 'AbortError')

describe('без ответа', () => {
  test.each(NETWORK_ERROR_MESSAGES.flatMap((text) => [text, `${text} (app.example.com)`]))(
    'голый TypeError «%s» — обрыв',
    (message) => {
      expect(describeFailure(new TypeError(message)).kind).toBe('network')
    },
  )

  test('список текстов браузеров полный', () => {
    expect([...NETWORK_ERROR_MESSAGES]).toEqual([
      'Failed to fetch',
      'Load failed',
      'NetworkError when attempting to fetch resource.',
      'The network connection was lost.',
      'The Internet connection appears to be offline.',
      'network error',
    ])
  })

  test.each([
    new TypeError("Cannot read properties of undefined (reading 'id')"),
    new TypeError('Failed to fetch dynamically imported module: https://app.example.com/_nuxt/a.js'),
    new Error('Failed to fetch'),
    'строка вместо ошибки',
    undefined,
  ])('своя ошибка %p — bug', (error) => {
    expect(describeFailure(error)).toMatchObject({ kind: 'bug', isOutcomeUnknown: false })
    expect(say(error)).toBe('Не получилось')
  })

  test('тело не той формы — обрыв, а не bug', () => {
    const error = new MalformedResponseError('Ожидали объект')
    expect(error).toBeInstanceOf(TypeError)
    expect(describeFailure(error).kind).toBe('network')
    expect(say(error, true)).toBe(UNKNOWN)
  })

  test('формы WebKit: вышедший срок отличает только причина сигнала', () => {
    const timedOut = new AbortController()
    timedOut.abort(new DOMException('signal timed out', 'TimeoutError'))
    const cancelled = new AbortController()
    cancelled.abort()
    expect(describeFailure(unanswered(webkitAbort(), { signal: timedOut.signal })).kind).toBe('timeout')
    expect(describeFailure(unanswered(webkitAbort(), { signal: cancelled.signal })).kind).toBe('aborted')
    expect(describeFailure(unanswered(new TypeError('Load failed'))).kind).toBe('network')
    expect(describeFailure(new TypeError('Load failed')).kind).toBe('network')
    expect(describeFailure(webkitAbort()).kind).toBe('network')
  })

  /* Firefox uses this name for a body cut off after 200: a bare error does not tell a cancellation from a dropped connection. */
  test('голый AbortError — обрыв: о записи молчать нельзя', () => {
    const bare = firefoxAbort()
    expect(describeFailure(bare).kind).toBe('network')
    expect(say(bare)).toBe('Нет связи, попробуйте ещё раз')
    expect(say(bare, true)).toBe(UNKNOWN)
  })

  test('FetchError с AbortError без погашенного сигнала — обрыв', () => {
    expect(describeFailure(unanswered(firefoxAbort())).kind).toBe('network')
    expect(describeFailure(unanswered(firefoxAbort(), { signal: new AbortController().signal })).kind).toBe('network')
  })

  test('отмена со своей причиной — отмена', () => {
    const controller = new AbortController()
    const reason = new Error('ушли со страницы')
    controller.abort(reason)
    const error = unanswered(reason, { signal: controller.signal })
    expect(describeFailure(error).kind).toBe('aborted')
    expect(say(error)).toBeUndefined()
  })

  test('обрыв не становится отменой от того, что сигнал погасили после', () => {
    const controller = new AbortController()
    controller.abort()
    expect(describeFailure(unanswered(new TypeError('Failed to fetch'), { signal: controller.signal })).kind).toBe(
      'network',
    )
  })

  test('снимок «нет сети» берётся в момент разбора', () => {
    const before = Object.getOwnPropertyDescriptor(navigator, 'onLine')
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    try {
      expect(describeFailure(new TypeError('Failed to fetch')).offline).toBe(true)
    } finally {
      if (before) Object.defineProperty(navigator, 'onLine', before)
      else Reflect.deleteProperty(navigator, 'onLine')
    }
    expect(describeFailure(new TypeError('Failed to fetch')).offline).toBe(false)
  })
})

/* `throw new Error('Выберите партнёра')` in our code: words for a person, but the kind stays `bug`, so the error goes to Sentry. */
describe('своя ошибка по-русски', () => {
  test('её слова показаны', () => {
    const error = new Error('Выберите партнёра')
    expect(describeFailure(error)).toMatchObject({ kind: 'bug', text: 'Выберите партнёра', isOutcomeUnknown: false })
    expect(say(error)).toBe('Выберите партнёра')
    expect(say(error, true)).toBe('Выберите партнёра')
  })

  /* Safari puts system messages in its own language into `TypeError` and `DOMException`: these are not the project's words. */
  test.each([
    new TypeError('Сетевое соединение потеряно.'),
    new RangeError('Неверная длина'),
    new DOMException('Доступ запрещён', 'NotAllowedError'),
    Object.assign(new Error('Поле не заполнено'), { name: 'CatalogError' }),
    { name: 'Error', message: 'Просто объект' },
    'Строка вместо ошибки',
  ])('не простой Error — без слов: %p', (error) => {
    expect(describeFailure(error).text).toBeUndefined()
  })

  test('список zod в message — подсказка, а не JSON', async () => {
    const { message } = await zodRefusal(z.object({ email: z.string('Укажите почту') }))
    expect(say(new Error(message))).toBe('Укажите почту')
  })
})

describe('словарь проекта', () => {
  const text = createFailureText({
    kinds: { unauthorized: 'Откройте приложение заново', server: 'Сбой на сервере' },
    codes: { ROUTE_NOT_FOUND: 'Приложение обновилось, перезагрузите страницу', INVALID_OTP: 'Неверный код' },
    unknownOutcome: 'Проверьте список',
  })
  const options = { fallback: 'Не получилось' }

  test('слова по виду заменяют умолчание и открывают fallback-видам свои', () => {
    expect(text(refused(401, ''), options)).toBe('Откройте приложение заново')
    expect(text(refused(500, ''), options)).toBe('Сбой на сервере')
    expect(text(refused(403, ''), options)).toBe('Не получилось')
    expect(text(unanswered(new TypeError('Failed to fetch')), options)).toBe('Нет связи, попробуйте ещё раз')
    expect(text(unanswered(new TypeError('Failed to fetch'), { method: 'POST' }), options)).toBe('Проверьте список')
  })

  test('слова по коду сильнее текста сервера и различают два 404', () => {
    const route = refused(404, { message: 'Маршрут не найден', data: { code: 'ROUTE_NOT_FOUND' } })
    const record = refused(404, { message: 'Операция не найдена', data: { code: 'NOT_FOUND' } })
    expect(text(route, options)).toBe('Приложение обновилось, перезагрузите страницу')
    expect(text(record, options)).toBe('Операция не найдена')
    expect(text(refused(400, { code: 'INVALID_OTP', message: 'Invalid OTP' }), options)).toBe('Неверный код')
  })

  test('код из тела не достаёт унаследованные свойства объекта', () => {
    expect(text(refused(400, { code: 'constructor', message: 'x' }), options)).toBe('Не получилось')
  })

  test('готовый Failure и свой класс ошибки поверх него принимаются как есть', () => {
    class ApiError extends Error {
      constructor(failure: Failure) {
        super(failure.kind)
        Object.assign(this, failure)
      }
    }
    const failure = describeFailure(refused(409, { message: 'Уже отправлено' }, 'POST'))
    const own = new ApiError(failure)
    expect(describeFailure(failure)).toBe(failure)
    expect(describeFailure(own) as unknown).toBe(own)
    expect(text(failure, options)).toBe('Уже отправлено')
    expect(text(own, options)).toBe('Уже отправлено')
  })
})

/* The server calls a third-party API through ofetch in Bun, which has its own error shapes.
   The deadlines are real: `AbortSignal.timeout` and socket reads do not obey fake timers. */
describe('формы в Bun', () => {
  let server: FaultServer
  beforeAll(async () => {
    server = await startFaultServer({})
  })
  afterAll(() => server.stop())

  const get = (path: string, signal?: AbortSignal, timeout?: number) =>
    ofetch(`${server.url}${path}`, { retry: 0, ...(signal && { signal }), ...(timeout && { timeout }) }).then(
      () => 'ответ',
      (error: unknown) => describeFailure(error).kind,
    )

  test('обрыв до ответа и посреди тела — network', async () => {
    expect(await get('/drop')).toBe('network')
    expect(await get('/cut')).toBe('network')
  })

  test('срок — timeout, и опцией ofetch, и сигналом, и посреди тела', async () => {
    expect(await get('/hang', undefined, 100)).toBe('timeout')
    expect(await get('/hang', timeoutSignal(100))).toBe('timeout')
    expect(await get('/stall', timeoutSignal(100))).toBe('timeout')
  })

  test('отмена вызывающим — aborted, даже когда задан и срок', async () => {
    const controller = new AbortController()
    const signal = timeoutSignal(5_000, controller.signal)
    setTimeout(() => controller.abort(), 50)
    expect(await get('/hang', signal)).toBe('aborted')
    expect(await get('/hang', timeoutSignal(5_000, controller.signal))).toBe('aborted')
  })

  test('срок вместе с сигналом вызывающего гаснет по сроку', async () => {
    expect(await get('/hang', timeoutSignal(100, new AbortController().signal))).toBe('timeout')
  })

  test('браузер без AbortSignal.timeout и any: срок работает', async () => {
    const saved = Object.getOwnPropertyDescriptors(AbortSignal)
    Object.assign(AbortSignal, { timeout: undefined, any: undefined })
    try {
      expect(await get('/hang', timeoutSignal(100))).toBe('timeout')
      expect(await get('/hang', timeoutSignal(100, new AbortController().signal))).toBe('timeout')
    } finally {
      Object.defineProperties(AbortSignal, { timeout: saved.timeout, any: saved.any })
    }
  })
})

test.each<[string, unknown, boolean]>([
  ['сеть оборвалась', new TypeError('Failed to fetch'), true],
  ['сервер упал', createError({ statusCode: 500 }), true],
  ['шлюз отвечает «сервера нет»', createError({ statusCode: 503 }), true],
  ['ошибка в коде чтения', new TypeError("Cannot read properties of undefined (reading 'id')"), true],
  ['нет права', createError({ statusCode: 403 }), false],
  ['такой записи нет', createError({ statusCode: 404 }), false],
  /* This is what vue-query calls a cancellation. */
  ['запрос отменил сам экран', new Error('CancelledError'), false],
])('isOutage: %s — %s', (_name, error, expected) => {
  expect(isOutage(error)).toBe(expected)
  expect(isOutage(describeFailure(error))).toBe(expected)
})
