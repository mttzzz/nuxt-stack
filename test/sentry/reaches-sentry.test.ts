import { expect, test } from 'bun:test'

import { HTTPError } from 'nitro/h3'

import { reachesSentry } from '../../src/test/sentry.ts'

/* What a project will see in its own unit test: the filter and the package's own rules together.
   The events themselves are in capture-nitro-error.test.ts. */

const PAUSED = 'PAUSED'
const errorReportFilter = (error: unknown): boolean => !(error instanceof HTTPError && error.message === PAUSED)

test.each<[string, unknown, boolean]>([
  ['сбой кода', new TypeError('boom'), true],
  ['намеренный 5xx', new HTTPError({ status: 503, message: 'лежит' }), true],
  ['намеренный 5xx, который отсеял фильтр', new HTTPError({ status: 503, message: PAUSED }), false],
  ['намеренный 4xx: до фильтра не доходит', new HTTPError({ status: 404, message: 'нет такого' }), false],
])('%s', (_name, error, reported) => {
  expect(reachesSentry(error, errorReportFilter)).toBe(reported)
})
