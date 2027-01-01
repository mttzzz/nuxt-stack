import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { setTimeout as delay } from 'node:timers/promises'

import { type Browser, chromium } from '@playwright/test'

import { type Step, STEPS, visit, type Visit, WINDOWS } from '../../src/test/inspect/visit.ts'
import { until } from '../../src/test/inspect/wait.ts'
import { type InspectWindow, openWindow } from '../../src/test/inspect/window.ts'
import { ACTED, ACTED_CORRECT } from './stand/act.ts'
import { CORRECT } from './stand/look.ts'
import { startStand } from './stand/server.ts'

/* Actions on a page: each breakage is named by its step, and on correct pages all steps stay silent. */
setDefaultTimeout(600_000)

const stand = startStand()
let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch()
})
afterAll(async () => {
  await browser.close()
  await stand.stop()
})

/* Pages in parallel: each takes up to five browser windows. */
let free = 4
const waiting: (() => void)[] = []

async function inspect(path: string, steps = STEPS): Promise<Visit> {
  if (free === 0) await new Promise<void>((resolve) => waiting.push(resolve))
  else free -= 1
  try {
    return await visit(
      { page: path, path },
      {
        open: (kind) =>
          openWindow(browser, { origin: stand.origin, foreign: /^https?:\/\/(?!127\.0\.0\.1)/u, ...WINDOWS[kind] }),
        steps,
        pressed: new Set(),
        deadline: Infinity,
      },
    )
  } finally {
    const next = waiting.shift()
    if (next === undefined) free += 1
    else next()
  }
}

describe.concurrent('поломки', () => {
  test.each(Object.entries(ACTED))('%s', async (path, { step, rule }) => {
    const { seen, failures } = await inspect(
      path,
      STEPS.filter(({ name }) => name === step),
    )
    expect(failures).toEqual([])
    expect(seen.map((finding) => finding.rule)).toContain(rule)
  })
})

test('a hint inside a window is looked at at every width, and told with the button that opens the window', async () => {
  const { seen } = await inspect(
    '/palette-hint',
    STEPS.filter(({ name }) => name === 'кнопки'),
  )
  expect(seen.map(({ rule, where, what }) => [rule, where, what])).toEqual([
    [
      'подсказка обрезана',
      'Поиск по порталу → input «Поиск»',
      expect.stringMatching(
        /^видно 2\d\d из 3\d\d px: «Страница, сотрудник, заказ, клиент или телефон» \(ширина 320–(?:360|400) px\)$/u,
      ),
    ],
  ])
})

/* The browser writes about the same refusal to the console. */
test('a refused request is named once', async () => {
  const { seen } = await inspect(
    '/refused',
    STEPS.filter(({ name }) => name === 'телефон'),
  )
  expect(seen.map(({ rule }) => rule)).toEqual(['сервер отказал'])
})

describe.concurrent('правильные страницы', () => {
  test.each([...Object.keys(ACTED_CORRECT), ...Object.keys(CORRECT)])('%s', async (path) => {
    const { seen, failures } = await inspect(path)
    expect(failures).toEqual([])
    expect(seen.map(({ step, rule, where, what }) => [step, rule, where, what])).toEqual([])
  })
})

test('icons are hovered one of each look, and nothing is pressed', async () => {
  const step = STEPS.find(({ name }) => name === 'компьютер')!
  let seen: unknown
  const { failures } = await inspect('/icon-rows', [
    {
      ...step,
      async run(window, tools) {
        const found = await step.run(window, tools)
        seen = await window.page.evaluate('({ hovered, pressed })')
        return found
      },
    },
  ])
  expect(failures).toEqual([])
  expect(seen).toEqual({ hovered: ['Изменить 1', 'Удалить 1'], pressed: 0 })
})

describe('a write that leaves long after its button', () => {
  const buttons = STEPS.find(({ name }) => name === 'кнопки')!
  const next: Step = {
    name: 'the next step',
    window: buttons.window,
    /* Longer than the write takes to leave. */
    run: () => delay(2_000, []),
  }
  async function walkPast(path: string, hold: (window: InspectWindow) => void): Promise<void> {
    const step: Step = {
      ...buttons,
      async run(window, tools) {
        hold(window)
        return buttons.run(window, tools)
      },
    }
    const { failures } = await inspect(path, [step, next])
    expect(failures).toEqual([])
    expect(stand.writes).not.toContain('POST /api/sign-out')
  }

  /* A busy machine: the walk is still finding the next button when the write of the previous one leaves. */
  test('is refused between two buttons', async () => {
    let isAsked = false
    await walkPast('/late-write', (window) => {
      const { call } = window
      let found = 0
      window.call = (async (name, ...args) => {
        if (name === 'spot' && ++found === 2) {
          isAsked = await until(() => window.asked.includes('POST /api/sign-out'), 10_000)
        }
        return call(name, ...args)
      }) as InspectWindow['call']
    })
    expect(isAsked).toBe(true)
  })

  test('is refused while the next step is leaving its page', async () => {
    let isAsked = false
    await walkPast('/late-write', (window) => {
      const { call, open } = window
      let isPressed = false
      window.call = (async (name, ...args) => {
        isPressed ||= name === 'spot'
        return call(name, ...args)
      }) as InspectWindow['call']
      window.open = async (path, options) => {
        if (isPressed) isAsked ||= await until(() => window.asked.includes('POST /api/sign-out'), 10_000)
        return open(path, options)
      }
    })
    expect(isAsked).toBe(true)
  })

  test('does not outlive the page in a window its button has opened', async () => {
    let isOpened = false
    await walkPast('/late-popup', (window) => {
      window.page.context().once('page', () => (isOpened = true))
    })
    expect(isOpened).toBe(true)
  })
})

/* Everything found has been clicked, typed into and submitted, yet the stand's data is intact. */
test('ни одна запись не дошла до сервера', () => {
  expect(stand.writes).toEqual([])
})
