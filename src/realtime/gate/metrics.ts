/* Prometheus text without a library: a handful of counters and one histogram. */

const BUCKETS = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 1]

const COUNTERS = {
  published: 'Publications written, one for each channel.',
  lost: 'Publications that Centrifugo has not confirmed.',
  refused: 'Calls refused, by reason.',
} as const

type Labels = Readonly<Record<string, string>>

/* The values are names of portals, calls and reasons: nothing in them to be escaped. */
const series = (labels: Labels): string =>
  Object.entries(labels)
    .map(([name, value]) => `${name}="${value}"`)
    .join(',')

export function createMetrics() {
  const counters = new Map(Object.keys(COUNTERS).map((name) => [name, new Map<string, number>()]))
  const durations = new Map<string, { buckets: number[]; sum: number; count: number }>()

  return {
    count(name: keyof typeof COUNTERS, labels: Labels, by = 1): void {
      if (by === 0) return
      const values = counters.get(name)!
      const key = series(labels)
      values.set(key, (values.get(key) ?? 0) + by)
    },
    took(labels: Labels, seconds: number): void {
      const key = series(labels)
      let found = durations.get(key)
      if (found === undefined) durations.set(key, (found = { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 }))
      for (const [index, bucket] of BUCKETS.entries()) if (seconds <= bucket) found.buckets[index]! += 1
      found.sum += seconds
      found.count += 1
    },
    text({ kept, isUp }: { kept: ReadonlyMap<string, number>; isUp: boolean }): string {
      const lines = [
        '# HELP realtime_gate_centrifugo_up Centrifugo carries out the calls.',
        '# TYPE realtime_gate_centrifugo_up gauge',
        `realtime_gate_centrifugo_up ${isUp ? '1' : '0'}`,
        '# HELP realtime_gate_kept_bytes What the publications of five minutes take in Valkey, by the count of this process.',
        '# TYPE realtime_gate_kept_bytes gauge',
        ...[...kept].map(([portal, bytes]) => `realtime_gate_kept_bytes{portal="${portal}"} ${String(bytes)}`),
      ]
      for (const [name, help] of Object.entries(COUNTERS)) {
        lines.push(`# HELP realtime_gate_${name}_total ${help}`, `# TYPE realtime_gate_${name}_total counter`)
        for (const [labels, value] of counters.get(name)!) {
          lines.push(`realtime_gate_${name}_total{${labels}} ${String(value)}`)
        }
      }
      const duration = 'realtime_gate_call_duration_seconds'
      lines.push(`# HELP ${duration} Time of a call that was not refused.`, `# TYPE ${duration} histogram`)
      for (const [labels, { buckets, sum, count }] of durations) {
        for (const [index, value] of buckets.entries()) {
          lines.push(`${duration}_bucket{${labels},le="${String(BUCKETS[index])}"} ${String(value)}`)
        }
        lines.push(
          `${duration}_bucket{${labels},le="+Inf"} ${String(count)}`,
          `${duration}_sum{${labels}} ${String(sum)}`,
          `${duration}_count{${labels}} ${String(count)}`,
        )
      }
      return `${lines.join('\n')}\n`
    },
  }
}
