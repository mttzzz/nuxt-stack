import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { type RealtimeKit, startRealtime } from '../../src/realtime/gate/kit.ts'
import { createMetrics, createPeaks } from '../../src/realtime/gate/metrics.ts'
import { isTime, readReport, TABLE } from '../../src/realtime/metrics.ts'
import { count, observe, startStats, takeReport } from '../../src/realtime/stats.ts'
import { createSums, sumsOf, textOf } from '../../src/realtime/sums.ts'
import { ask, closeTabs, KEYS, openTab, until } from './gate-helpers.ts'
import { scrape } from './metrics-scrape.ts'
import { startFakeGate } from './server-gate.ts'

/* Every number against what is known to have happened: so many tabs opened, so many messages sent. */

setDefaultTimeout(60_000)

const labels = { portal: 'my-app' }

describe('the gate', () => {
  let kit: RealtimeKit
  beforeAll(async () => {
    kit = await startRealtime({ portals: KEYS })
  })
  afterAll(() => kit?.stop())
  afterEach(closeTabs)

  test('tabs, people, what is written and what is delivered, in messages and bytes', async () => {
    /* 6 people: one with three tabs, a visitor who looks as the first of them, and one who is only looked at. */
    const users = ['1', '1', '1', '2', '3', '4', '5']
    const tabs = await Promise.all(
      users.map((user, at) =>
        openTab(kit, { user, circles: ['all', `user/${user}`, ...(at < 5 ? ['group/a' as const] : [])] }),
      ),
    )
    await openTab(kit, { user: '1', circles: ['all', 'user/1'], isVisit: true })
    await openTab(kit, { user: '6', circles: ['all', 'user/6'], isVisit: true })
    await openTab(kit, { user: '1', circles: ['all', 'user/1'], portal: 'other' })
    const before = await scrape(kit.api)

    for (let at = 0; at < 4; at += 1)
      await ask(kit, 'publish', {
        messages: [{ to: ['group/a', 'user/1'], frame: { t: 'claims', d: { ids: ['17'] } } }],
      })
    await ask(kit, 'publish', { messages: [{ to: ['all'], frame: { t: 'settings' } }] })
    await until(() => tabs.every(({ heard }) => heard.some(({ frame }) => frame.t === 'settings')), 'the last message')

    const seen = await scrape(kit.gate)
    expect([seen('realtime_gate_sockets', labels), seen('realtime_gate_people', labels)]).toEqual([9, 5])
    expect([
      seen('realtime_gate_sockets', { portal: 'other' }),
      seen('realtime_gate_people', { portal: 'other' }),
    ]).toEqual([1, 1])
    const of = (name: string) =>
      [
        { kind: 'group', topic: 'claims' },
        { kind: 'user', topic: 'claims' },
        { kind: 'all', topic: 'settings' },
      ].map((words) => seen(`realtime_gate_${name}_total`, { ...labels, ...words }))
    expect(of('published')).toEqual([4, 4, 1])
    expect(of('delivered')).toEqual([4 * 5, 4 * 4, 9])
    expect(seen('realtime_gate_delivered_peak', labels)).toBeWithin(9, 46)

    /* What Centrifugo itself says it has sent. */
    const after = await scrape(kit.api)
    const sent = (name: string): number => {
      const words = { frame_type: 'push_publication' }
      return after(name, words) - before(name, words)
    }
    expect(sent('centrifugo_transport_messages_sent')).toBe(45)
    const bytes = seen('realtime_gate_delivered_bytes_total', labels)
    expect(Math.abs(bytes / sent('centrifugo_transport_messages_sent_size') - 1)).toBeLessThan(0.05)
  })

  test('a portal nobody is in has a zero; one message in ten seconds says when it was committed', async () => {
    const tab = await openTab(kit, { user: '8', circles: ['user/8'], portal: 'other' })
    for (let at = 0; at < 3; at += 1)
      await ask(
        kit,
        'publish',
        { messages: [{ to: ['user/8'], frame: { t: 'claims' }, age: 4000 }] },
        { portal: 'other' },
      )
    await until(() => tab.heard.length === 3, 'three messages')
    const stamps = tab.heard.map(({ frame }) => ('s' in frame ? frame.s : undefined))
    expect(stamps.slice(1)).toEqual([undefined, undefined])
    expect(Date.now() - stamps[0]!).toBeWithin(4000, 6000)
    await until(
      async () => (await scrape(kit.gate)).text.includes('realtime_gate_sockets{portal="my-app"} 0\n'),
      'the tabs of the former test have gone, and the line is there',
    )
  })

  test('what a pod hands over is added up under its own portal; what is not in the table is left out', async () => {
    const sums = [
      ['reads /api/claims/:id same', [3]],
      ['fresh screen', [2.5, 0, 0, 1, 0, 1]],
      ['log_bytes', [4096, 1]],
    ] as const
    for (const portal of ['my-app', 'my-app', 'other'] as const) {
      expect(await ask(kit, 'stats', { sums }, { portal })).toEqual({ status: 200, body: { ok: true } })
    }
    const wrong = [
      ['reads /api/claims/:id same', [-1]],
      ['reads /api/claims/:id lots', [1]],
      ['reads /api/claims/17 same', [1]],
      ['reads /api/<b> same', [1]],
      ['gate_published all claims', [1e6]],
      ['toString', [1]],
      ['people anna', [1]],
      ['fresh screen', ['1']],
      'reads',
    ]
    await ask(kit, 'stats', { sums: wrong })
    const seen = await scrape(kit.gate)
    expect(seen('realtime_reads_total', { ...labels, route: '/api/claims/:id', brought: 'same' })).toBe(6)
    expect(seen('realtime_reads_total', { ...labels, route: 'other' })).toBe(2)
    expect(seen('realtime_reads_total', { portal: 'other' })).toBe(3)
    expect(seen('realtime_fresh_seconds_bucket', { ...labels, stage: 'screen', le: '0.5' })).toBe(2)
    expect(seen('realtime_fresh_seconds_bucket', { ...labels, le: '+Inf' })).toBe(4)
    expect([seen('realtime_fresh_seconds_sum', labels), seen('realtime_fresh_seconds_count', labels)]).toEqual([5, 4])
    expect([seen('realtime_log_bytes_sum', labels), seen('realtime_log_bytes_count', labels)]).toEqual([8192, 2])
    expect(seen('realtime_gate_folded_total', labels)).toBe(7)
    expect(seen.text).not.toMatch(/anna|17"|<b>|toString/u)
    expect((await ask(kit, 'stats', { sums: 'all' })).status).toBe(422)
  })
})

describe('the lines of a portal', () => {
  const linesOf = (text: string): string[] => text.split('\n').filter((line) => line.includes('portal="my-app"'))

  test('a hundred tables and routes: the rest are summed under `other`, nothing is lost, and an incident finds room', () => {
    const metrics = createMetrics()
    for (let at = 0; at < 100; at += 1) {
      const name = `table-${String.fromCodePoint(97 + (at % 26), 97 + Math.floor(at / 26))}`
      metrics.count('gate_delivered', 2, 'my-app', 'all', name)
      metrics.take('my-app', [
        [`reads /api/${name} new`, [1]],
        [`run_seconds /api/${name}`, [0.5]],
        [`changes ${name}`, [1]],
      ])
    }
    /* Every histogram there is, and a word of everything else. */
    const words = Object.entries(TABLE).flatMap(([name, { kind, labels: own }]) => {
      const rows = own.reduce<string[]>(
        (all, [, allowed]) => {
          const said = allowed === 'open' ? ['/api'] : kind === 'time' ? allowed : allowed.slice(0, 1)
          return all.flatMap((row) => said.map((word) => `${row} ${word}`))
        },
        [name],
      )
      return rows.map((key): [string, number[]] => [key, kind === 'count' ? [1] : [1, 1]])
    })
    for (const call of ['publish', 'other']) metrics.took('my-app', call, 0.01)
    metrics.take('my-app', words)
    metrics.count('gate_refused', 1, 'my-app', 'memory')
    const text = metrics.text([], true)
    const lines = linesOf(text)
    expect(lines.length).toBeLessThanOrEqual(301)
    const sum = (name: string) =>
      lines.filter((line) => line.startsWith(`${name}{`)).reduce((all, line) => all + Number(line.split(' ').at(-1)), 0)
    expect(sum('realtime_gate_delivered_total')).toBe(200)
    expect(sum('realtime_reads_total')).toBe(101)
    expect(sum('realtime_run_seconds_total')).toBe(51)
    expect(text).toContain('topic="other"')
    const absent = words.filter(([key]) => {
      const [name = '', ...said] = key.split(' ')
      const closed = said.filter((word) => word !== '/api')
      return !lines.some(
        (line) => line.startsWith(`realtime_${name}`) && closed.every((word) => line.includes(`"${word}"`)),
      )
    })
    expect(absent).toEqual([])
    expect(text).toContain('reason="memory"')
    expect(sum('realtime_gate_folded_total')).toBeGreaterThan(0)
  })

  test('many portals share what one pod may show at all', () => {
    const metrics = createMetrics(40)
    for (let portal = 0; portal < 40; portal += 1) {
      for (let at = 0; at < 26 * 26; at += 1) {
        const name = String.fromCodePoint(97 + (at % 26), 97 + Math.floor(at / 26))
        metrics.count('gate_delivered', 1, `portal-${String(portal)}`, 'all', name)
      }
    }
    const lines = metrics
      .text([], true)
      .split('\n')
      .filter((line) => line !== '' && !line.startsWith('#'))
    expect(lines.length).toBeLessThan(5000)
  })

  test('the busiest second is seen for a minute', () => {
    let at = 1_000_000
    const peaks = createPeaks(() => at)
    for (const by of [5, 40, 3]) {
      peaks.add('my-app', by)
      peaks.add('my-app', by)
      at += 1000
    }
    at += 55_000
    expect(peaks.all()).toEqual([['my-app', 80]])
    at += 3000
    expect(peaks.all()).toEqual([['my-app', 6]])
    at += 3_600_000
    expect(peaks.all()).toEqual([['my-app', 0]])
  })
})

describe('a report of a tab', () => {
  test('arrives as it was said', () => {
    const sums = createSums(isTime)
    sums.count('tab_seconds', 540.12345, 'visible')
    sums.count('marks', 3, 'read')
    sums.count('marks', 1, 'read')
    sums.observe('fresh', 0.7, 'screen')
    sums.observe('fresh', 0.2, 'screen')
    sums.observe('behind', 400)
    const text = textOf(sums.take())
    expect(text).toBe(
      'tab_seconds visible=540.123;marks read=4;fresh screen=0.9,0,1,0,1;behind=400,0,0,0,0,0,0,0,0,0,0,1',
    )
    expect(readReport(sumsOf(text))).toEqual({ sums: sumsOf(text), isCut: false })
    expect(sums.take()).toEqual([])
  })

  test.each([
    ['a tab open for a year', 'tab_seconds visible=31536000', 'tab_seconds visible=1200'],
    [
      'the same in parts',
      'tab_seconds visible=1000;tab_seconds hidden=1000',
      'tab_seconds visible=1000;tab_seconds hidden=200',
    ],
    ['words of an old tab', 'tab_seconds shown=5;clicks=7;marks read=1', 'marks read=1'],
    ['a counter of the pod', 'reads /api/claims new=5;calls_lost silent=9', ''],
    ['no numbers', 'marks read=a;marks idle=;marks merged=Infinity;marks applied=-4;=;;', 'marks idle=0'],
    ['a histogram without an observation', 'fresh screen=1e9,0,0', ''],
    ['more seconds than observations can have', 'behind=1000000,1', ''],
    ['a longer histogram than there is', `behind=1${',1'.repeat(40)}`, ''],
  ])('%s is held to what can be', (_what, said, taken) => {
    expect(readReport(sumsOf(said))).toEqual({ sums: sumsOf(taken), isCut: true })
  })
})

describe('a pod', () => {
  let gate: ReturnType<typeof startFakeGate>
  let stop: () => Promise<void>
  const sent = () =>
    gate.requests.filter(({ call }) => call === 'stats').map(({ body }) => Object.fromEntries(body.sums))
  const start = (everyMs?: number) => {
    gate = startFakeGate()
    stop = startStats({ url: gate.url, key: 'k' }, everyMs)
  }
  afterEach(() => gate.stop())

  test('hands its sums over once; what a silent gate has not taken comes with the next', async () => {
    start()
    count('passes', 2, 'connection', 'given')
    observe('line_wait', 0.3, 'usual')
    takeReport('marks read=4;tab_seconds visible=9e9', 'session-1')
    gate.state.mood = 503
    await stop()
    expect(sent()).toHaveLength(1)
    gate.state.mood = 'up'
    gate.requests.length = 0
    stop = startStats({ url: gate.url, key: 'k' })
    count('passes', 1, 'connection', 'given')
    await stop()
    expect(sent()).toEqual([
      {
        'passes connection given': [3],
        'line_wait usual': [0.3, 0, 0, 1],
        'marks read': [4],
        'tab_seconds visible': [1200],
        'tab_reports cut': [1],
      },
    ])
    gate.requests.length = 0
    stop = startStats({ url: gate.url, key: 'k' })
    await stop()
    expect(sent()).toEqual([])
  })

  test('is quiet when the gate does not know the call: neither a question nor a sum', async () => {
    start(10)
    gate.state.mood = 404
    for (let turn = 0; turn < 20; turn += 1) {
      count('passes', 1, 'connection', 'given')
      await Bun.sleep(10)
    }
    await stop()
    expect(sent()).toHaveLength(1)
  })

  test('one session that reports without an end is heard sixty times', async () => {
    start()
    for (let at = 0; at < 500; at += 1) takeReport('tab_seconds visible=1200', 'session-2')
    takeReport('tab_seconds visible=10', 'session-3')
    takeReport('x'.repeat(5000), 'session-4')
    await stop()
    expect(sent()).toEqual([
      { 'tab_seconds visible': [60 * 1200 + 10], 'tab_reports taken': [61], 'tab_reports refused': [441] },
    ])
  })
})
