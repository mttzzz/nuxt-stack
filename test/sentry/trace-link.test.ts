import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { INVALID_SPAN_CONTEXT, context, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { TracerProvider } from '@opentelemetry/sdk-trace'
import { captureException, captureMessage, continueTrace } from '@sentry/bun'

import { traceLinkIntegration } from '../../src/sentry/runtime/utils/trace-link.ts'
import { startSdk } from './helpers/sdk.ts'

/* Real Sentry and OpenTelemetry SDKs. The browser sent its trace: Sentry continues it,
   and without the integration the event would carry it. */

const BROWSER = { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) }
const sdk = startSdk({ integrations: [traceLinkIntegration()] })

beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
  trace.setGlobalTracerProvider(new TracerProvider())
})
afterAll(async () => {
  context.disable()
  trace.disable()
  await sdk.stop()
})

const fromBrowser = (act: () => void) =>
  continueTrace({ sentryTrace: `${BROWSER.traceId}-${BROWSER.spanId}-0`, baggage: undefined }, act)

describe('трасса события', () => {
  test('внутри спана проекта — его, без родителя из браузера', async () => {
    const span = trace.getTracer('test').startSpan('запрос')
    context.with(trace.setSpan(context.active(), span), () => {
      fromBrowser(() => {
        captureException(new Error('в спане'))
        captureMessage('в спане')
      })
    })
    const { traceId, spanId } = span.spanContext()
    const traces = (await sdk.take()).map(({ contexts }) => contexts?.trace)

    expect(traces).toMatchObject(Array.from({ length: 2 }, () => ({ trace_id: traceId, span_id: spanId })))
    expect(traces.filter((link) => link !== undefined && 'parent_span_id' in link)).toEqual([])
  })

  test.each([
    ['вне спана', () => context.active()],
    ['в спане с пустым контекстом', () => trace.setSpan(context.active(), trace.wrapSpanContext(INVALID_SPAN_CONTEXT))],
  ])('%s — та, что ведёт Sentry', async (_name, active) => {
    context.with(active(), () => {
      fromBrowser(() => captureMessage('вне спана'))
    })
    expect((await sdk.take()).map(({ contexts }) => contexts?.trace)).toMatchObject([
      { trace_id: BROWSER.traceId, parent_span_id: BROWSER.spanId },
    ])
  })
})
