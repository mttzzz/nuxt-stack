import { expect, setDefaultTimeout, test } from 'bun:test'

import { ALERTS, dashboard, ROWS } from '../../scripts/realtime-dashboard.ts'
import { startRealtime } from '../../src/realtime/gate/kit.ts'
import { createMetrics } from '../../src/realtime/gate/metrics.ts'
import { TABLE } from '../../src/realtime/metrics.ts'
import { ask, closeTabs, KEYS, openTab } from './gate-helpers.ts'
import { scrape } from './metrics-scrape.ts'

/* A metric that is renamed leaves an empty panel and an alert that never fires, and nobody hears of either. */

setDefaultTimeout(60_000)

const queries = [
  ...ROWS.flatMap(({ panels }) => panels.flatMap((panel) => panel.queries.map(([query]) => query))),
  ...ALERTS.map(({ query }) => query),
]

test('every query asks for a metric that is there, by labels and words it has', async () => {
  const kit = await startRealtime({ portals: KEYS })
  const metrics = createMetrics()
  metrics.take(
    'my-app',
    Object.entries(TABLE).flatMap(([name, { kind, labels }]) => {
      const rows = labels.reduce<string[]>(
        (all, [, words]) => all.flatMap((row) => (words === 'open' ? ['/api'] : words).map((word) => `${row} ${word}`)),
        [name],
      )
      return rows.map((key) => [key, kind === 'count' ? [1] : [1, 1]])
    }),
  )
  try {
    await openTab(kit, { user: '1', circles: ['all', 'user/1', 'group/a', 'session/1'] })
    for (const circle of ['all', 'user/1', 'group/a', 'session/1', 'item/a/1'] as const)
      await ask(kit, 'publish', { messages: [{ to: [circle], frame: { t: 'claims' } }] })
    await ask(kit, 'publish', { messages: [{ to: ['stream/1'], frame: { t: 'frame' } }] })
    await ask(kit, 'publish', { messages: 1 })
    const [gate, centrifugo] = [await scrape(kit.gate), await scrape(kit.api)]
    const lines = `${gate.text}\n${centrifugo.text}\n${metrics.text([], true)}`.split('\n')
    /* Seen only when it happens: the words of the gate's own code. */
    const rare =
      /^realtime_gate_(?:lost|folded)_total$|reason="(?:rate|memory|size|pair|path|streams)"|transport="(?:sse|http_stream)"|kind="(?:item|stream)"/u
    const missing = new Set<string>()
    for (const query of queries) {
      /* A counter appears together with its first value, and `increase` does not count that one. */
      expect(query).not.toContain('increase(')
      for (const { groups } of query.matchAll(/(?<name>(?:realtime|centrifugo)_\w+)\{(?<labels>[^}]*)\}/gu)) {
        const { name = '', labels = '' } = groups ?? {}
        if (name.startsWith('centrifugo_')) expect(labels).toContain('job="realtime"')
        const wanted = [...labels.matchAll(/(?<label>\w+)="(?<word>[^"]*)"/gu)]
          .map(({ groups: found }) => `${found!.label}="${found!.word}"`)
          .filter((pair) => !pair.startsWith('job='))
        const isThere = lines.some(
          (line) =>
            /^[{ ]/u.test(line.slice(name.length)) &&
            line.startsWith(name) &&
            wanted.every((pair) => line.includes(pair)),
        )
        if (!isThere && !rare.test(name) && !wanted.some((pair) => rare.test(pair)))
          missing.add(`${name} ${wanted.join()}`)
      }
    }
    expect([...missing]).toEqual([])
  } finally {
    closeTabs()
    await kit.stop()
  }
})

test('the file names no portal and no host, and what a person reads is there for every panel', () => {
  const text = JSON.stringify(dashboard())
  expect(text).not.toMatch(/https?:|\.(?:biz|by|com|kz|ru)\b/u)
  const panels = ROWS.flatMap((row) => row.panels)
  expect(new Set(panels.map(({ title }) => title)).size).toBe(panels.length)
  for (const { title, description, queries: own, type } of panels) {
    expect(`${title} ${description}`).toMatch(/[а-я]/u)
    expect(description.length).toBeGreaterThan(40)
    if (type === 'timeseries') expect(own.every(([, legend]) => legend !== undefined)).toBe(true)
  }
})
