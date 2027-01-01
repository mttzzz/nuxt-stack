import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Browser, chromium } from '@playwright/test'

import { openPixels, type Pixels } from '../../src/test/inspect/ios/pixels.ts'
import {
  displaced,
  type Hand,
  keyboard,
  lists,
  look,
  turnAndBack,
  turnTyping,
  typeInto,
  windows,
} from '../../src/test/inspect/ios/steps.ts'
import { walkHeld } from '../../src/test/inspect/ios/walk.ts'
import { heldWindow } from '../../src/test/inspect/ios/window.ts'
import { browserCode } from '../../src/test/inspect/page.ts'
import { album } from '../../src/test/inspect/pictures.ts'
import { FIELDS } from '../../src/test/inspect/steps/open.ts'
import { type Bridge, openBridge } from '../../src/test/ios/bridge.ts'
import { chooseDevices, KINDS } from '../../src/test/ios/devices.ts'
import { macPlace } from '../../src/test/ios/mac.ts'
import { type FakeDevice, fakeDevice } from './stand/device.ts'
import { HELD, HELD_CORRECT } from './stand/held.ts'
import { startStand } from './stand/server.ts'

/* The walk on iOS. What a page does to a finger and a keyboard is tried on a stand-in; what iOS does to the page, only on a Mac. */
setDefaultTimeout(120_000)

const HOME = process.cwd()
let browser: Browser
let dir: string
beforeAll(async () => {
  browser = await chromium.launch()
  dir = await mkdtemp(join(tmpdir(), 'nuxt-stack-ios-'))
  process.chdir(dir)
})
afterAll(async () => {
  process.chdir(HOME)
  await browser.close()
  await rm(dir, { recursive: true, force: true })
})

describe('which devices', () => {
  const type = (name: string) => ({ name, identifier: name.replaceAll(' ', '-') })
  const runtime = (version: string, names: string[]) => ({
    identifier: `runtime.iOS-${version.replace('.', '-')}`,
    version,
    isAvailable: true,
    supportedDeviceTypes: names.map(type),
  })
  const names = [
    'iPhone 9 Pro',
    'iPhone 18 Pro',
    'iPhone 17 Pro',
    'iPhone 13 Pro Max',
    'iPhone 13 mini',
    'iPad mini (A17 Pro)',
    'iPad Pro 13-inch (M5)',
  ]

  test('of the newest iOS, the newest model of each family; one that is there is not created anew', () => {
    const there = { name: 'mine', udid: 'U-17', state: 'Shutdown', deviceTypeIdentifier: 'iPhone-17-Pro' }
    const found = chooseDevices({
      runtimes: [runtime('9.3', ['iPhone SE (1st generation)']), runtime('27.3', names)],
      devices: { 'runtime.iOS-27-3': [there] },
    })
    expect(found.map(({ kind, name, udid }) => [kind.id, name, udid])).toEqual([
      ['small', 'iPhone 13 mini', undefined],
      ['notch', 'iPhone 13 Pro Max', undefined],
      ['newest', 'iPhone 17 Pro', 'U-17'],
      ['mini', 'iPad mini (A17 Pro)', undefined],
      ['big', 'iPad Pro 13-inch (M5)', undefined],
    ])
  })

  test('without a Mac the missing variables are named', () => {
    expect(macPlace({ NUXT_STACK_IOS_MAC: 'mac' })).toEqual(['NUXT_STACK_IOS_FOLDER', 'NUXT_STACK_IOS_XCODE'])
  })
})

test('`inspect --ios` without a Mac is not green: it says what is missing and ends with 2', async () => {
  const cli = join(HOME, 'src/cli/index.ts')
  const { PATH } = process.env
  const run = Bun.spawn(['bun', cli, 'inspect', '--ios'], { env: { PATH }, stdout: 'pipe', stderr: 'pipe' })
  expect(await run.exited).toBe(2)
  expect(await new Response(run.stderr).text()).toMatch(/^Не проверено: .*NUXT_STACK_IOS_MAC/u)
})

describe('what stands elsewhere', () => {
  const mark = (kind: string, top: number) => ({ kind, box: [0, top, 400, 40] as [number, number, number, number] })

  test('a part that has moved is named, one that has come or gone is not compared', () => {
    expect(displaced([mark('header', 0), mark('main', 40)], [mark('header', 0), mark('main', 80)])).toStartWith(
      'main: ',
    )
    expect(displaced([mark('header', 0)], [mark('header', 1), mark('footer', 700)])).toBeUndefined()
    expect(displaced([mark('nav', 0), mark('nav', 40)], [mark('nav', 40)])).toBeUndefined()
  })
})

describe('on a stand-in for the phone', () => {
  const stand = startStand()
  let bridge: Bridge
  let pixels: Pixels
  let device: FakeDevice
  let hand: Hand
  let start: ReturnType<typeof heldWindow>['start']
  const visitor = {
    cookies: [{ name: 'role', value: 'admin', path: '/', httpOnly: true }],
    storage: [{ name: 'known', value: 'yes' }],
  }

  beforeAll(async () => {
    bridge = openBridge({ target: stand.origin, code: `${await browserCode()};nuxtStackInspect.fakeKeyboard()` })
    pixels = await openPixels(browser)
    const origin = `http://127.0.0.1:${String(bridge.port)}`
    device = await fakeDevice(browser, `${origin}/ok-lists`)
    const window = heldWindow({
      bridge,
      driver: device.driver,
      pixels,
      origin,
      theme: 'light',
      openAddress: device.show,
      install: async () => '',
      photograph: album('pictures', {}),
    })
    ;({ start } = window)
    hand = { window, radius: 40, pressed: new Set() }
    await start('Safari', ['PORTRAIT', 'LANDSCAPE'])
    await window.turn('PORTRAIT')
  })
  afterAll(async () => {
    await device.page.context().close()
    await pixels.close()
    await bridge.close()
    await stand.stop()
  })

  test('the ruler finds where the page lies on the screen and where the keyboard begins', () => {
    expect(hand.window.frame()).toEqual({
      screen: { width: 400, height: 850 },
      left: 0,
      top: 50,
      keyboard: 490,
      areas: { top: 0, right: 0, bottom: 34, left: 0 },
    })
  })

  test('after a turn the areas of the notch are waited for', async () => {
    const { window } = hand
    await window.reload('/ok-held')
    await window.turn('LANDSCAPE')
    expect((await window.held()).areas).toMatchObject({ left: 60, right: 60 })
    await window.turn('PORTRAIT')
  })

  test('the page is opened as somebody: cookies and storage of the sign-in, none of whoever was here before', async () => {
    const { window } = hand
    const seen = (): Promise<[string, string | null]> =>
      window.run('return [document.cookie, localStorage.getItem("known")]')
    expect(await window.enter(visitor, '/ok-lists')).toBe(true)
    /* Hidden from the page, as the sign-in has set it. */
    expect(await seen()).toEqual(['', 'yes'])
    const cookies = await device.page.context().cookies()
    expect(cookies.map(({ name, value }) => [name, value])).toEqual([['role', 'admin']])
    await window.enter({ cookies: [], storage: [] }, '/ok-lists')
    expect(await seen()).toEqual(['', null])
    expect(await device.page.context().cookies()).toEqual([])
  })

  test('after a press no write reaches the server, until the page is left', async () => {
    const { window } = hand
    const save = (): Promise<number> =>
      window.run('return (await fetch("/api/save", { method: "POST", body: "{}" })).status')
    await window.reload('/ok-lists')
    expect(await save()).toBe(200)
    await window.click({ x: 5, y: 700 })
    expect(await save()).toBe(500)
    expect(stand.writes).toEqual(['POST /api/save'])
    await window.open('/clients')
    expect(await save()).toBe(200)
  })

  test('no file is saved: iOS would show it instead of the page', async () => {
    const { window } = hand
    await window.reload('/ok-lists')
    let saved = 0
    device.page.on('download', () => (saved += 1))
    await window.run(`
      const link = document.createElement('a')
      Object.assign(link, { href: URL.createObjectURL(new Blob(['1'])), download: 'report.txt', textContent: 'Скачать' })
      link.click()
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      document.body.prepend(link)
      link.style.cssText = 'position:fixed;left:0;top:0;width:90px;height:60px;z-index:99;background:#fff'`)
    await window.click({ x: 40, y: 30 })
    await Bun.sleep(500)
    expect(saved).toBe(0)
  })

  test('a page asks the system for nothing: its question would lie over the page', async () => {
    const { window } = hand
    await window.reload('/ok-lists')
    expect(await window.run<string>('return Notification.requestPermission()')).toBe('denied')
  })

  test('a device that does not hear the finger is not green', async () => {
    const { window } = hand
    await window.reload('/ok-held')
    const click = window.click.bind(window)
    window.click = async () => {}
    hand.deaf = 0
    try {
      const type = async (): Promise<unknown> => typeInto(hand, (await window.call('spot', FIELDS, 0))!)
      for (let left = 7; left > 0; left -= 1) expect(await type()).toEqual([])
      await expect(type()).rejects.toThrow('не открыли клавиатуру')
    } finally {
      window.click = click
    }
  })

  /** Everything a device does with a page. */
  async function inspect(path: string) {
    const { window } = hand
    hand.pressed = new Set()
    await window.reload(path)
    const found = await look(hand)
    for (const step of [
      () => keyboard(hand, 2),
      () => lists(hand),
      () => windows(hand, path),
      () => turnTyping(hand),
      async () => Object.values(await turnAndBack(hand)).flat(),
    ]) {
      await window.reload(path)
      found.push(...((await step()) ?? []))
    }
    return found
  }

  test.each(Object.entries(HELD).filter(([, { isReal }]) => !isReal))('%s', async (path, { rule }) => {
    const found = await inspect(path)
    expect(found.map((finding) => finding.rule)).toContain(rule)
  })

  test('a finding has a picture of the whole screen', async () => {
    await hand.window.reload('/held-tall')
    const finding = (await look(hand)).find(({ rule }) => rule === HELD['/held-tall']!.rule)
    const size = new DataView(await Bun.file(finding!.picture!).arrayBuffer())
    expect([size.getUint32(16), size.getUint32(20)]).toEqual([400, 850])
  })

  test.each(Object.keys(HELD_CORRECT))('%s is clean', async (path) => {
    expect(await inspect(path)).toEqual([])
  })
})

const place = macPlace()
describe.skipIf(Array.isArray(place))('on the simulator of a Mac (NUXT_STACK_IOS_MAC)', () => {
  test('every planted defect is found, and the clean page is clean', async () => {
    if (Array.isArray(place)) return
    const defects = Object.entries(HELD)
    const stand = startStand([...defects.map(([path]) => path), ...Object.keys(HELD_CORRECT)])
    try {
      const report = await walkHeld(
        browser,
        { stack: { host: stand.origin, assertReady: async () => {}, previewEnv: () => ({}) } },
        place,
        { kinds: KINDS.filter(({ id }) => id === 'newest'), log: (line) => console.log(line) },
      )
      const onPage = (path: string): string[] =>
        report.causes.filter(({ pages }) => pages.includes(path)).map(({ text }) => text)
      for (const [path, { rule }] of defects) {
        /* A page may have to be dragged to show it, and that is done once. */
        if (path !== '/held-drag') expect(onPage(path)).toContainEqual(expect.stringContaining(rule))
      }
      expect(report.causes.map(({ key }) => key)).toContainEqual(
        expect.stringMatching(/^страницу можно сдвинуть .* страница$/u),
      )
      for (const path of Object.keys(HELD_CORRECT)) expect(onPage(path)).toEqual([])
      expect(report.failures).toEqual([])
    } finally {
      await stand.stop()
    }
  }, 900_000)
})
