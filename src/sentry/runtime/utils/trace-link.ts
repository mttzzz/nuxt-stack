import { trace } from '@opentelemetry/api'
import type { Event, Integration } from '@sentry/core'

/* An event captured inside an OpenTelemetry span of the project itself carries its trace_id and span_id:
   otherwise the trace cannot be found from the issue.

   The hook is `preprocessEvent`: a context already on the event takes priority over the one the SDK computes.
   Later hooks leave `parent_span_id` from the foreign context, and the span gets a parent it does not have.
   Outside a span the event is left untouched. */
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
