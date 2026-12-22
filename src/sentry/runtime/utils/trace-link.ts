import { trace } from '@opentelemetry/api'
import type { Event, Integration } from '@sentry/core'

/* Событие, пойманное внутри спана OpenTelemetry самого проекта, несёт его trace_id и span_id: иначе из issue не найти трассу.

   Точка — `preprocessEvent`: контекст, уже лежащий на событии, важнее вычисленного SDK. Более поздние хуки оставляют от чужого контекста
   `parent_span_id`, и у спана появляется родитель, которого у него нет. Вне спана событие не трогаем. */
export function traceLinkIntegration(): Integration {
  return {
    name: 'TraceLink',
    setup(client) {
      client.on('preprocessEvent', (event: Event) => {
        const span = trace.getActiveSpan()?.spanContext()
        if (event.type !== undefined || span === undefined || !trace.isSpanContextValid(span)) return
        event.contexts = {
          ...event.contexts,
          trace: { ...event.contexts?.trace, trace_id: span.traceId, span_id: span.spanId },
        }
      })
    },
  }
}
