import { afterAll, expect, test } from 'bun:test'

import { HTTPError } from 'nitro/h3'

import { captureNitroError } from '../../src/sentry/runtime/utils/capture-nitro-error.ts'
import { startSdk, titlesOf } from './helpers/sdk.ts'

/* The error shapes Nitro passes to the `error` hook. The same on a real server is in app.test.ts. */

const sdk = startSdk({})
afterAll(() => sdk.stop())

/** How h3 wraps an uncaught handler error: the status and `data` are copied from it. */
const wrapped = (error: Error) => Object.assign(new HTTPError(error), { unhandled: true })

/** A `createError` error from the h3 v1 copy inside a library. */
class H3Error extends Error {
  static readonly __h3_error__ = true
  readonly statusCode: number
  constructor(message: string, statusCode: number) {
    super(message)
    this.statusCode = statusCode
  }
}

const upstreamError = () =>
  Object.assign(new Error('[GET] "https://api.example.com/orders": 401'), {
    name: 'FetchError',
    status: 401,
    statusCode: 401,
    data: { phone: 'BODY-SECRET' },
  })

const always = () => true

test.each<[string, unknown, string[]]>([
  ['намеренный 4xx', new HTTPError({ status: 404, message: 'нет такого' }), []],
  ['намеренный 4xx из h3 v1', new H3Error('нет такого', 404), []],
  ['он же, обёрнутый h3 v2', wrapped(new H3Error('нет такого', 404)), []],
  ['намеренный 5xx', new HTTPError({ status: 503, message: 'лежит' }), ['HTTPError: лежит']],
  ['чужой 401 под обёрткой', wrapped(upstreamError()), ['FetchError: [GET] "https://api.example.com/orders": 401']],
  ['чужой 401 без обёртки: плагин, кеш', upstreamError(), ['FetchError: [GET] "https://api.example.com/orders": 401']],
  [
    'ошибка обработчика Node: исходная лежит в настройках обёртки',
    new HTTPError({ unhandled: true, cause: new TypeError('внутри') }),
    ['TypeError: внутри'],
  ],
])('%s', async (_name, error, titles) => {
  captureNitroError(error, {}, always)
  expect(titlesOf(await sdk.take())).toEqual(titles)
})

test('данные уходят только у намеренной ошибки и только свои: тело ответа внешнего API — нет', async () => {
  captureNitroError(new HTTPError({ status: 502, message: 'своя', data: { code: 'STORAGE' } }), {}, always)
  const [own] = await sdk.take()
  expect(own?.extra).toEqual({ appData: { code: 'STORAGE' } })

  const foreign = Object.assign(upstreamError(), { status: 500 })
  const rethrown = new HTTPError({ status: 502, cause: foreign, data: foreign.data })
  const errors = [
    wrapped(foreign),
    new HTTPError(Object.assign(upstreamError(), { status: 502 })),
    rethrown,
    new HTTPError({ status: 500, cause: rethrown, data: rethrown.data }),
  ]
  for (const error of errors) captureNitroError(error, {}, always)
  const events = await sdk.take()
  expect(events).toHaveLength(errors.length)
  expect(JSON.stringify(events)).not.toContain('BODY-SECRET')
})

test('фильтр проекта получает ошибку такой, какой её отдал Nitro, и решает последним', async () => {
  const seen: unknown[] = []
  const reject = (error: unknown): boolean => {
    seen.push(error)
    return false
  }
  const outage = new HTTPError({ status: 503, data: { code: 'EXPECTED' } })
  captureNitroError(outage, {}, reject)
  captureNitroError(new HTTPError({ status: 404 }), {}, reject)

  expect(seen).toEqual([outage])
  expect(await sdk.take()).toEqual([])
})
