import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, rm, truncate } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type axeCore from 'axe-core'
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  chromium,
  type Locator,
  type Page,
} from 'playwright-core'

import { createChunkGuard } from '../../src/deploy-guard/runtime/chunk-guard.ts'
import type { VoiceFile, VoiceMessage } from '../../src/voice/types.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { MESSAGES, RECORDING, summaryOf, TRANSCRIPT } from './menu.samples.ts'
import { type Api, apiOf, type Fault, type MenuFixture, NOW, serveApi, startMenuFixture } from './menu.stand.ts'

/* Many files and a voice in «Чат с поддержкой»: in the field, in a sent message, and what must not lose them. */
setDefaultTimeout(120_000)

let fixture: MenuFixture
let tmp: string

beforeAll(async () => {
  fixture = await startMenuFixture()
  tmp = await mkdtemp(join(tmpdir(), 'voice-cargo-'))
}, 600_000)
afterAll(async () => {
  await fixture.stop()
  await rm(tmp, { recursive: true, force: true })
})

const axe = await Bun.file(Bun.resolveSync('axe-core/axe.min.js', import.meta.dir)).text()

const MESSAGE = '/api/voice/messages'
const TICKET = '/api/voice/files'
const MB = 1024 * 1024

const quiet = (messages?: VoiceMessage[]): Api =>
  apiOf({ summary: summaryOf({ unread: 0 }), ...(messages && { messages }) })

/* A file of a given size that takes no room. */
async function sparse(name: string, size: number): Promise<string> {
  const path = join(tmp, name)
  await Bun.write(path, '')
  await truncate(path, size)
  return path
}

/* Keeps every microphone stream the page took, and refuses with `window.refusal` when a test asks it to. */
function watchMicrophone(): void {
  const devices = navigator.mediaDevices
  if (!devices?.getUserMedia) return
  const take = devices.getUserMedia.bind(devices)
  const streams: MediaStream[] = []
  Object.assign(window, { streams })
  devices.getUserMedia = async (constraints) => {
    const { refusal } = window as unknown as { refusal?: string }
    if (refusal) throw new DOMException('refused', refusal)
    const stream = await take(constraints)
    streams.push(stream)
    return stream
  }
}

interface Open extends BrowserContextOptions {
  api?: Api
  init?: () => void
}

describe.each(engines)('$name', ({ name, launch }) => {
  const records = name === 'chromium'
  let browser: Browser
  let context: BrowserContext
  let page: Page
  let api: Api

  beforeAll(async () => {
    browser = records
      ? await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
      : await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => context.close())

  async function open(path = '/transactions', { api: own = quiet(), init, ...options }: Open = {}) {
    api = own
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: 'ru-RU',
      timezoneId: 'UTC',
      colorScheme: 'light',
      ...options,
    })
    await serveApi(context, api, fixture.origin)
    await context.addInitScript(watchMicrophone)
    if (init) await context.addInitScript(init)
    page = await context.newPage()
    /* A clock that goes on: Vue skips a second listener of an event made in the same millisecond. */
    await page.clock.install({ time: NOW })
    await page.goto(`${fixture.origin}${path}`)
    await page.getByRole('heading', { level: 1 }).waitFor()
  }

  const sidebar = (): Locator => page.getByTestId('sidebar')
  const line = (): Locator => sidebar().locator('[data-voice-line=say]')
  const panel = (): Locator => page.getByRole('dialog', { name: 'Чат с поддержкой' })
  const main = (): Locator => panel().locator('[data-voice-composer]')
  const field = (): Locator => main().getByRole('textbox', { name: 'Сообщение' })
  /* A bubble of a sent message. */
  const messageOf = (id: number): Locator => panel().locator(`[data-voice-row="m${id}"]`)
  /* The bubble of what is on its way or did not go. */
  const going = (): Locator => panel().locator('[data-voice-row^="o"]')
  const button = (words: string | RegExp, inside: Locator = main()): Locator =>
    inside.getByRole('button', { name: words, exact: typeof words === 'string' })
  const images = (inside: Locator = main()): Locator => inside.getByRole('list', { name: 'Картинки' }).getByRole('img')
  const rows = (inside: Locator = main()): Locator => inside.getByRole('list', { name: 'Файлы' }).getByRole('listitem')
  const writes = (path: string) => api.writes.filter((write) => write.path === path)
  const still = (): Promise<unknown> =>
    page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
          .map((animation) => animation.finished.catch(() => {})),
      ),
    )

  async function until(read: () => unknown, expected: unknown): Promise<void> {
    for (let attempt = 0; attempt < 100 && !Bun.deepEquals(await read(), expected); attempt += 1)
      await page.waitForTimeout(50)
    expect(await read()).toEqual(expected)
  }

  async function openPanel(): Promise<void> {
    await line().click()
    await field().waitFor()
    await still()
  }
  async function closed(): Promise<void> {
    await page.keyboard.press('Escape')
    await panel().waitFor({ state: 'detached' })
  }

  /* Drops files on an element, as a person drags them from a folder. */
  async function drop(on: Locator, files: [name: string, type: string][]): Promise<void> {
    await on.evaluate((element, given) => {
      const data = new DataTransfer()
      for (const [fileName, type] of given) data.items.add(new File(['bytes'], fileName, { type }))
      element.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
    }, files)
  }
  async function paste(on: Locator, fileName: string): Promise<void> {
    await on.evaluate((element, given) => {
      const data = new DataTransfer()
      data.items.add(new File(['png'], given, { type: 'image/png' }))
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, fileName)
  }

  async function send(text: string): Promise<void> {
    await field().fill(text)
    await field().press('Enter')
  }

  async function violations(): Promise<string[]> {
    await still()
    if (!(await page.evaluate('Boolean(globalThis.axe)'))) await page.evaluate(axe)
    return page.evaluate(async () => {
      for (const element of [document.documentElement, document.body]) {
        element.style.setProperty('overflow', 'visible', 'important')
      }
      const engine = (window as unknown as { axe: typeof axeCore }).axe
      const found = await engine.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      })
      return found.violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ html }) => html).join(' | ')}`)
    })
  }

  /* Whether all the microphones taken are let go. */
  const isReleased = (): Promise<boolean> =>
    page.evaluate(() =>
      (window as unknown as { streams: MediaStream[] }).streams
        .flatMap((stream) => stream.getTracks())
        .every((track) => track.readyState === 'ended'),
    )
  /* Speaks for a while. */
  async function speak(): Promise<void> {
    await button('Голосом').click()
    await button('Удалить запись').waitFor()
    await page.waitForTimeout(1300)
  }
  /* The microphone goes away in the middle: what was said stays in the field. */
  const unplug = (): Promise<void> =>
    page.evaluate(() => {
      const stream = (window as unknown as { streams: MediaStream[] }).streams.at(-1)!
      stream.getTracks()[0]!.dispatchEvent(new Event('ended'))
    })
  async function keptRecording(): Promise<void> {
    await speak()
    await unplug()
    await main().locator('[data-voice-player]').waitFor()
  }

  test('files are small copies four in a row and rows; many fold, each can be taken away, addresses are let go', async () => {
    await open('/transactions', {
      init: () => {
        const decode = window.createImageBitmap
        let held = 0
        Object.assign(window, { decoded: 0 })
        window.createImageBitmap = (async (...given: Parameters<typeof decode>) => {
          held += 1
          const state = window as unknown as { decoded: number }
          state.decoded = Math.max(state.decoded, held)
          const bitmap = await decode(...given)
          const close = bitmap.close.bind(bitmap)
          bitmap.close = () => {
            held -= 1
            close()
          }
          return bitmap
        }) as typeof decode
      },
    })
    await openPanel()
    /* Photos of a phone, a document of each kind and a picture no browser draws. */
    await field().evaluate(async (element) => {
      const data = new DataTransfer()
      const canvas = document.createElement('canvas')
      canvas.width = 4032
      canvas.height = 3024
      const draw = canvas.getContext('2d')!
      for (let at = 1; at <= 13; at += 1) {
        draw.fillStyle = `hsl(${at * 27} 60% 45%)`
        draw.fillRect(0, 0, canvas.width, canvas.height)
        const blob = await new Promise<Blob>((resolve) => canvas.toBlob((made) => resolve(made!), 'image/jpeg'))
        data.items.add(new File([blob], `Фото ${at}.jpg`, { type: 'image/jpeg' }))
      }
      for (const [fileName, type] of [
        ['Накладные.xlsx', ''],
        ['Акт.pdf', 'application/pdf'],
        ['Видео.mp4', 'video/mp4'],
        ['Письмо.eml', 'message/rfc822'],
        ['Архив.zip', 'application/zip'],
        ['Снимок.heic', 'image/heic'],
      ] as const) {
        data.items.add(new File(['bytes'], fileName, { type }))
      }
      element.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
    })
    await until(() => images().count(), 7)
    await until(() => rows().count(), 4)
    await main()
      .getByText(/^19 файлов, /u)
      .waitFor()
    const copies = await images().evaluateAll(async (all) => {
      await Promise.all(all.map((image) => (image as HTMLImageElement).decode()))
      return all.map((image) => {
        const { src, naturalWidth, naturalHeight } = image as HTMLImageElement
        const { top } = image.getBoundingClientRect()
        return { isBlob: src.startsWith('blob:'), naturalWidth, naturalHeight, top: Math.round(top), src }
      })
    })
    /* Never the photos themselves, and no two decoded at once. */
    expect(copies.map(({ isBlob, naturalWidth, naturalHeight }) => [isBlob, naturalWidth, naturalHeight])).toEqual(
      copies.map(() => [true, 320, 256]),
    )
    expect(await page.evaluate(() => (window as unknown as { decoded: number }).decoded)).toBe(1)
    expect(new Set(copies.slice(0, 4).map(({ top }) => top)).size).toBe(1)
    expect(copies[4]!.top).toBeGreaterThan(copies[0]!.top)
    await button('ещё 6').click()
    await until(() => images().count(), 13)
    await button('Ещё 2 файла').click()
    await until(() => rows().count(), 6)
    expect(await rows().allInnerTexts()).toContainEqual(expect.stringContaining('Снимок.heic'))
    const readable = (address: string) =>
      page.evaluate(
        (src) =>
          fetch(src).then(
            () => true,
            () => false,
          ),
        address,
      )
    expect(await readable(copies[0]!.src)).toBe(true)
    await button('Убрать «Фото 1.jpg»').click()
    await until(() => images().count(), 12)
    expect(await readable(copies[0]!.src)).toBe(false)
  })

  test('too many, too big, too much together: said at once, the good ones stay', async () => {
    await open()
    await openPanel()
    const picker = main().locator('input[type=file]')
    await picker.setInputFiles([
      await sparse('big.bin', 201 * MB),
      await sparse('heavy-1.bin', 190 * MB),
      await sparse('heavy-2.bin', 190 * MB),
      await sparse('heavy-3.bin', 190 * MB),
    ])
    const notice = main().getByRole('alert')
    await until(
      () => notice.innerText(),
      'Файл «big.bin» больше 200 МБ. Всё вместе не больше 500 МБ, не поместилось ещё 1',
    )
    await until(() => rows().count(), 2)
    await main().getByText('2 файла, 380 МБ').waitFor()
    await picker.setInputFiles([
      { name: 'пусто.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) },
      ...Array.from({ length: 29 }, (_, at) => ({
        name: `${at}.txt`,
        mimeType: 'text/plain',
        buffer: Buffer.from('x'),
      })),
    ])
    await until(
      () => notice.innerText(),
      'Файл «пусто.txt» пустой. Не больше 30 файлов в одном сообщении, не поместилось ещё 1',
    )
    await main()
      .getByText(/^30 файлов, /u)
      .waitFor()
  })

  test('a drop and a paste anywhere on the panel go to the field; files alone can be sent', async () => {
    await open()
    await openPanel()
    await drop(panel().locator('[data-voice-scroller]'), [['скрин.pdf', 'application/pdf']])
    await until(() => rows().count(), 1)
    await paste(field(), 'image.png')
    await button('Убрать «Снимок экрана.png»').waitFor()
    await button('Отправить').click()
    await until(() => writes(MESSAGE).length, 1)
    expect(writes(MESSAGE)[0]).toMatchObject({
      body: { text: '', files: [{ key: 'voice/1' }, { key: 'voice/2' }] },
      key: expect.any(String),
    })
    await until(
      () =>
        main()
          .getByRole('button', { name: /^Убрать/u })
          .count(),
      0,
    )
  })

  test('a failed send keeps everything in its bubble, and «Повторить» goes on with what has arrived', async () => {
    await open()
    await openPanel()
    await drop(field(), [
      ['раз.pdf', 'application/pdf'],
      ['два.pdf', 'application/pdf'],
    ])
    api.fault = (method, path) => (method === 'POST' && path === MESSAGE ? 'refuse' : undefined)
    await send('Не сходится')
    await going().getByRole('alert').filter({ hasText: 'Не отправилось' }).waitFor()
    expect(await rows(going()).count()).toBe(2)
    expect(await going().innerText()).toContain('Не сходится')
    expect(await field().inputValue()).toBe('')
    api.fault = undefined
    await button('Повторить', going()).click()
    await until(() => writes(MESSAGE).length, 2)
    expect(writes(TICKET)).toHaveLength(2)
    expect(writes(MESSAGE)[1]!.body).toMatchObject({ files: [{ key: 'voice/1' }, { key: 'voice/2' }] })
    await until(() => going().count(), 0)
  })

  test('leaving asks while files lie unsent, and only then', async () => {
    await open()
    await openPanel()
    const asks = () =>
      page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      })
    await field().fill('только слова')
    expect(await asks()).toBe(false)
    await drop(field(), [['акт.pdf', 'application/pdf']])
    await until(asks, true)
    await button('Убрать «акт.pdf»').click()
    await until(asks, false)
    /* Words that did not go are kept, as those of the field; a file would be lost. */
    api.fault = (method, path) => (method === 'POST' && path === MESSAGE ? 'refuse' : undefined)
    await field().press('Enter')
    await going().getByRole('alert').waitFor()
    expect(await asks()).toBe(false)
    await button('Удалить', going()).click()
    await field().fill('слова с файлом')
    await drop(field(), [['акт.pdf', 'application/pdf']])
    await field().press('Enter')
    await going().getByRole('alert').waitFor()
    expect(await asks()).toBe(true)

    /* A tab that is gone all the same says what has to be attached again, and lets the words be taken back. */
    page.on('dialog', (dialog) => void dialog.accept())
    await page.reload()
    await openPanel()
    await going().getByText('Не сохранилось: акт.pdf').waitFor()
    expect(await button('Повторить', going()).count()).toBe(0)
    /* What is written after it does not wait for it. */
    api.fault = undefined
    await field().fill('следом')
    await field().press('Enter')
    await until(() => api.messages.some(({ text }) => text === 'следом'), true)
    await button('Изменить', going()).click()
    await until(() => field().inputValue(), 'слова с файлом')
    await until(() => going().count(), 0)
  })

  test('the package does not reload a tab that holds something unsent', async () => {
    await open()
    await openPanel()
    const next = 'ffffffff-0000-4000-8000-000000000000'
    const headers = { 'x-app-build-id': next }
    await context.route('**/builds/latest.json*', (route) =>
      route.fulfill({ headers, json: { id: next, timestamp: Date.now() } }),
    )
    await context.route('**', (route) =>
      route.request().method() === 'HEAD' ? route.fulfill({ status: 200, headers }) : route.fallback(),
    )
    await drop(field(), [['акт.pdf', 'application/pdf']])
    await closed()
    expect(await page.evaluate(() => (window as unknown as { checkBuild: () => Promise<string> }).checkBuild())).toBe(
      'outdated',
    )
    const mark = () => page.evaluate(() => (window as unknown as { marked?: number }).marked)
    await page.evaluate(() => Object.assign(window, { marked: 1 }))
    await sidebar().getByRole('link', { name: 'Заявки' }).click()
    await page.waitForURL('**/orders')
    await page.waitForTimeout(500)
    expect(await mark()).toBe(1)
    await openPanel()
    await button('Убрать «акт.pdf»').click()
    await closed()
    await sidebar().getByRole('link', { name: 'Документы' }).click()
    /* In the middle of the reload there is no page to ask. */
    await until(() => mark().catch(() => 'reloading'), undefined)
    expect(new URL(page.url()).pathname).toBe('/documents')
  })

  test('a page whose code is gone does not reload a tab that holds something unsent, and says why', async () => {
    await open()
    await context.route(/\/_nuxt\/[^/]+\.js$/u, async (route) => {
      const response = await route.fetch()
      const body = await response.text()
      if (body.includes('updates-page-chunk')) return route.fulfill({ status: 404, body: 'gone' })
      return route.fulfill({ response, body })
    })
    await page.reload()
    await page.getByRole('heading', { level: 1 }).waitFor()
    await openPanel()
    await drop(field(), [['акт.pdf', 'application/pdf']])
    await closed()
    await page.evaluate(() => Object.assign(window, { marked: 1 }))
    await sidebar().locator('[data-voice-line=news]').click()
    await page.getByRole('link', { name: /Все обновления/u }).click()
    /* A screen reader has its own copy of a notice. */
    await page.getByText('Отправьте или уберите неотправленное').first().waitFor()
    expect(await page.evaluate(() => (window as unknown as { marked?: number }).marked)).toBe(1)
  })

  test('a sent message: the recording with its words, pictures in a row that open large, other files as rows', async () => {
    await open()
    await openPanel()
    const sent = messageOf(1)
    await sent.scrollIntoViewIfNeeded()
    const slider = sent.getByRole('slider', { name: 'Место в записи' })
    expect(await slider.getAttribute('aria-valuetext')).toBe('0:00 из 0:42')
    const words = sent.getByText(`«${TRANSCRIPT}»`)
    const lines = () =>
      words.evaluate((element) => Math.round(element.clientHeight / parseFloat(getComputedStyle(element).lineHeight)))
    await until(lines, 3)
    await sent.getByRole('button', { name: 'Весь текст' }).click()
    expect(await lines()).toBeGreaterThan(3)
    await sent.getByText('расшифровано автоматически').waitFor()
    const cells = sent.getByRole('list', { name: 'Картинки' }).getByRole('button')
    await until(() => cells.count(), 6)
    expect(await cells.last().innerText()).toBe('+8')
    expect(await rows(sent).count()).toBe(1)
    await sent.getByRole('button', { name: 'Ещё 3 файла' }).click()
    await until(() => rows(sent).count(), 4)

    const viewer = page.getByRole('dialog', { name: /^Картинка/u })
    const title = () => viewer.getByRole('heading').innerText()
    await cells.first().click()
    await viewer.waitFor()
    expect(await title()).toBe('Картинка 1 из 13')
    await page.keyboard.press('ArrowRight')
    await until(title, 'Картинка 2 из 13')
    await viewer.getByRole('button', { name: 'Предыдущая картинка' }).click()
    await page.keyboard.press('ArrowLeft')
    await until(title, 'Картинка 13 из 13')
    /* A finger to the left brings the next one. */
    await viewer.getByRole('img').evaluate((image) => {
      image.dispatchEvent(new PointerEvent('pointerdown', { clientX: 300, bubbles: true }))
      image.dispatchEvent(new PointerEvent('pointerup', { clientX: 120, bubbles: true }))
    })
    await until(title, 'Картинка 1 из 13')
    await page.keyboard.press('Escape')
    await viewer.waitFor({ state: 'detached' })
    expect(await panel().isVisible()).toBe(true)
    await cells.last().click()
    expect(await title()).toBe('Картинка 6 из 13')
  })

  test('the wave is where one is in the recording, one recording plays at a time, an unknown kind is downloaded', async () => {
    const second: VoiceFile = { ...RECORDING, id: 'v2', url: '/api/voice/files/v2' }
    const unknown: VoiceFile = { ...RECORDING, id: 'v3', url: '/api/voice/files/v3', type: 'audio/x-none' }
    const messages = [{ ...MESSAGES[1]!, files: [RECORDING, second, unknown] }]
    await open('/transactions', { api: quiet(messages) })
    await openPanel()
    const sliders = panel().getByRole('slider')
    await until(() => sliders.count(), 2)
    await panel().getByRole('link', { name: 'Скачать запись, 0:42' }).waitFor()
    await sliders.first().focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await until(() => sliders.first().getAttribute('aria-valuenow'), '4')
    await page.keyboard.press('End')
    await until(() => sliders.first().getAttribute('aria-valuenow'), '42')
    await page.keyboard.press('Home')
    const playing = () =>
      page.evaluate(() => [...document.querySelectorAll('audio')].map((audio) => !audio.paused).slice(0, 2))
    const play = panel().getByRole('button', { name: 'Слушать запись 0:42' })
    await play.first().click()
    await until(playing, [true, false])
    /* The button of the first one is another now; until then a press would pause it. */
    await panel().getByRole('button', { name: 'Пауза' }).waitFor()
    await play.first().click()
    await until(playing, [false, true])
    await sliders.first().scrollIntoViewIfNeeded()
    const box = await sliders.first().boundingBox()
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await until(
      async () => Math.abs((await page.evaluate(() => document.querySelector('audio')!.currentTime)) - 21) < 1.5,
      true,
    )
  })

  test('a recording that did not come is asked for again: once by itself, then by the person', async () => {
    let drops = 1
    api = quiet([{ ...MESSAGES[1]!, files: [RECORDING] }])
    await open('/transactions', { api })
    api.fault = (_method, path) => (path === RECORDING.url && drops-- > 0 ? 'drop' : undefined)
    await openPanel()
    const isPlaying = (): Promise<boolean> =>
      page.evaluate(() =>
        [...document.querySelectorAll('audio')].some(({ paused, readyState }) => !paused && readyState > 1),
      )
    const play = (): Promise<void> => panel().getByRole('button', { name: 'Слушать запись 0:42' }).click()
    await play()
    await until(isPlaying, true)
    expect(
      await panel()
        .getByRole('link', { name: /^Скачать запись/u })
        .count(),
    ).toBe(0)
    await panel().getByRole('button', { name: 'Пауза' }).waitFor()
    await context.close()

    drops = 2
    api = quiet([{ ...MESSAGES[1]!, files: [RECORDING] }])
    await open('/transactions', { api })
    api.fault = (_method, path) => (path === RECORDING.url && drops-- > 0 ? 'drop' : undefined)
    await openPanel()
    await play()
    await panel().getByRole('link', { name: 'Скачать запись, 0:42' }).waitFor()
    await panel().getByRole('button', { name: 'Запись не загрузилась. Повторить' }).click()
    await until(isPlaying, true)
    await panel().getByRole('button', { name: 'Пауза' }).waitFor()
  })

  test('a picture that does not load keeps its place; a kind no browser is sure to draw becomes a row', async () => {
    const stored = (id: string, fileName: string, type: string): VoiceFile => ({
      id,
      name: fileName,
      type,
      size: 1000,
      url: `/api/voice/files/${id}`,
    })
    const files = [stored('a', 'Снимок.png', 'image/png'), stored('b', 'Фото.heic', 'image/heic')]
    api = quiet([{ ...MESSAGES[1]!, files }])
    await open('/transactions', { api })
    api.fault = (_method, path) => (path.startsWith(`${TICKET}/`) ? 'refuse' : undefined)
    await openPanel()
    const sent = messageOf(1)
    await until(() => rows(sent).allInnerTexts(), [expect.stringContaining('Фото.heic')])
    await until(() => sent.locator('img').count(), 0)
    expect(await sent.getByRole('list', { name: 'Картинки' }).getByRole('button').count()).toBe(1)
  })

  test('a single picture is whole in its bubble, one of several fills its cell', async () => {
    const shot = (id: string): VoiceFile => ({
      id,
      name: `${id}.png`,
      type: 'image/png',
      size: 48_000,
      url: `/api/voice/files/${id}`,
    })
    await open('/transactions', {
      api: quiet([
        { ...MESSAGES[1]!, id: 2, files: [shot('a'), shot('b')] },
        { ...MESSAGES[1]!, id: 1, files: [shot('c')] },
      ]),
    })
    await openPanel()
    const fits = (id: number): Promise<string[]> =>
      messageOf(id)
        .locator('img')
        .evaluateAll((all) => all.map((image) => getComputedStyle(image).objectFit))
    await until(() => fits(1), ['contain'])
    expect(await fits(2)).toEqual(['cover', 'cover'])
    /* No bands beside it: the box has the shape of the picture, here a square. */
    await until(
      () =>
        messageOf(1)
          .locator('img')
          .evaluate((image) => Math.round((100 * image.clientWidth) / image.clientHeight)),
      100,
    )
  })

  test('words of a recording: awaited while the message is young, shown once read', async () => {
    const at = new Date(NOW).toISOString()
    const recorded = (transcript: string | null): VoiceFile => ({
      ...RECORDING,
      recording: { ...RECORDING.recording!, transcript },
    })
    const young = { ...MESSAGES[1]!, id: 3, at, files: [recorded(null)] }
    const old = { ...MESSAGES[1]!, id: 1, files: [{ ...recorded(null), id: 'v9', url: '/api/voice/files/v9' }] }
    await open('/transactions', { api: quiet([young, old]) })
    await openPanel()
    await messageOf(3).getByText('Расшифровываем…').waitFor()
    expect(await messageOf(1).getByText('Расшифровываем…').count()).toBe(0)
    api.messages = [{ ...young, files: [recorded('')] }, old]
    await page.clock.fastForward(15_000)
    await messageOf(3).getByText('Речи не слышно').waitFor()
  })

  test('the greeting names a voice only where recording is possible, and so does the button', async () => {
    const empty = () => quiet([])
    await open('/transactions', {
      api: empty(),
      init: () => Object.defineProperty(window, 'MediaRecorder', { value: undefined }),
    })
    await openPanel()
    await panel().getByText('Можно текстом или скриншотом.').waitFor()
    expect(await button('Голосом').count()).toBe(0)
    await context.close()
    await open('/transactions', { api: empty() })
    await openPanel()
    if (records) {
      await panel().getByText('Можно текстом, голосом или скриншотом.').waitFor()
      await button('Голосом').waitFor()
    } else {
      await panel().getByText('Можно текстом или скриншотом.').waitFor()
    }
  })

  test('the lines of the menu are the size of its links', async () => {
    await open()
    const look = (place: Locator) =>
      place.evaluate((element) => {
        const icon = element.querySelector('svg, .iconify')!.getBoundingClientRect()
        return { size: getComputedStyle(element).fontSize, icon: [icon.x, icon.width], height: element.clientHeight }
      })
    const link = await look(sidebar().getByRole('link', { name: 'Заявки' }))
    expect(await look(line())).toEqual(link)
    expect(await look(sidebar().locator('[data-voice-line=news]'))).toEqual(link)
  })

  test('the words of a card entry stand under its title, the dot alone beside them; a read entry is not indented', async () => {
    await open()
    await sidebar().locator('[data-voice-line=news]').click()
    await page.getByRole('link', { name: /Все обновления/u }).waitFor()
    await still()
    const left = (entry: Locator, part: string) =>
      entry.locator(part).evaluate((element) => Math.round(element.getBoundingClientRect().left))
    const entries = page.locator('[data-nuxt-stack-voice-card] li')
    const unread = entries.nth(0)
    const title = await left(unread, '[data-voice-title]')
    expect([await left(unread, '[data-voice-line-text]'), await left(unread, '[data-voice-try]')]).toEqual([
      title,
      title,
    ])
    const dot = await left(unread, '[data-voice-unseen]')
    expect(title).toBeGreaterThan(dot)
    expect(await left(entries.nth(2), '[data-voice-title]')).toBe(dot)
  })

  if (records) {
    test('«Голосом» takes the place of the line; «Отправить» ends the recording and sends it at once', async () => {
      await open()
      await openPanel()
      await button('Голосом').click()
      await button('Удалить запись').waitFor()
      await until(() => button('Отправить').evaluate((element) => element === document.activeElement), true)
      await main().getByRole('status').filter({ hasText: 'Идёт запись' }).waitFor({ state: 'attached' })
      expect(await field().count()).toBe(0)
      await until(async () => (await main().innerText()).includes('0:01'), true)
      /* The fake microphone beeps: the wave shows it. */
      await until(
        () =>
          main()
            .locator('[data-voice-wave] span')
            .evaluateAll((bars) => bars.some((bar) => (bar as HTMLElement).clientHeight > 4)),
        true,
      )
      expect(writes(TICKET)).toEqual([])
      const held = Promise.withResolvers<Fault | void>()
      api.fault = (method, path) => (method === 'POST' && path === MESSAGE ? held.promise : undefined)
      await button('Отправить').click()
      await field().waitFor()
      expect(await isReleased()).toBe(true)
      /* On its way, it can be listened to; a recorder does not write the length of its `webm`, so seeking goes by the measured one. */
      const slider = going().getByRole('slider')
      const seconds = Number(await slider.getAttribute('aria-valuemax'))
      expect(seconds).toBeGreaterThanOrEqual(1)
      await slider.focus()
      await page.keyboard.press('End')
      await until(
        async () =>
          Math.abs(
            (await going()
              .locator('audio')
              .evaluate((audio: HTMLAudioElement) => audio.currentTime)) - seconds,
          ) < 1,
        true,
      )
      held.resolve()
      await until(() => writes(MESSAGE).length, 1)
      const [sent] = writes(MESSAGE)
      expect(sent!.body).toMatchObject({ text: '', files: [{ key: 'voice/1', recording: { seconds } }] })
      const { peaks } = (sent!.body as { files: { recording: { peaks: number[] } }[] }).files[0]!.recording
      expect(peaks.length).toBeGreaterThan(5)
      expect(peaks.length).toBeLessThanOrEqual(64)
      expect(Math.max(...peaks)).toBeGreaterThan(10)
      expect(writes(TICKET)[0]!.body).toMatchObject({ type: expect.stringMatching(/^audio\//u) })
      await until(() => going().count(), 0)
    })

    test('a recording is deleted with its button, and stops by itself at ten minutes', async () => {
      await open()
      await openPanel()
      await button('Голосом').click()
      await button('Удалить запись').click()
      await button('Голосом').waitFor()
      await until(isReleased, true)
      expect(await main().locator('[data-voice-player]').count()).toBe(0)
      await speak()
      await page.clock.fastForward(600_000)
      await main().getByRole('alert').filter({ hasText: 'Запись остановлена: 10 минут — это предел' }).waitFor()
      expect(await main().getByRole('slider').getAttribute('aria-valuemax')).toBe('600')
      expect(await isReleased()).toBe(true)
      expect(writes(MESSAGE)).toEqual([])
    })

    test('it goes on with the panel shut: the line shows the time and opens it, also collapsed and on another page', async () => {
      await open()
      await openPanel()
      await button('Голосом').click()
      await button('Удалить запись').waitFor()
      await closed()
      const said = sidebar().locator('[data-voice-recording]')
      await until(async () => (await said.innerText()).trim() === '0:01', true)
      expect(await line().getAttribute('aria-label')).toBe('Чат с поддержкой: идёт запись')
      await sidebar().getByRole('link', { name: 'Заявки' }).click()
      await page.waitForURL('**/orders')
      await sidebar().getByRole('button', { name: 'Свернуть меню' }).click()
      await until(async () => (await sidebar().boundingBox())!.width, 64)
      await said.waitFor()
      expect((await line().boundingBox())!.width).toBeLessThanOrEqual(32)
      await line().click()
      await button('Отправить').click()
      await until(() => writes(MESSAGE).length, 1)
      await until(() => said.count(), 0)
    })

    test.each([
      ['NotAllowedError', 'Доступ к микрофону запрещён. Разрешите его для этого сайта в настройках браузера.'],
      ['NotFoundError', 'Микрофон не найден.'],
      ['NotReadableError', 'Микрофон занят другой программой или не отвечает.'],
    ])('a refused microphone, %s: its own words, and the button stays', async (refusal, words) => {
      await open()
      await openPanel()
      await page.evaluate((given) => Object.assign(window, { refusal: given }), refusal)
      await button('Голосом').click()
      await main().getByRole('alert').filter({ hasText: words }).waitFor()
      expect(await button('Удалить запись').count()).toBe(0)
      expect(await button('Голосом').isEnabled()).toBe(true)
    })

    test('a microphone unplugged in the middle: what was said is kept', async () => {
      await open()
      await openPanel()
      await speak()
      await unplug()
      await main().getByRole('alert').filter({ hasText: 'Микрофон отключился. Записанное сохранено.' }).waitFor()
      await main().locator('[data-voice-player]').waitFor()
      expect(await isReleased()).toBe(true)
    })

    test('a sign-out lets the microphone go: another person in the portal, or the session gone', async () => {
      await open('/transactions?watch')
      await openPanel()
      await button('Голосом').click()
      await button('Удалить запись').waitFor()
      await page.evaluate(() => (window as unknown as { signOut: () => void }).signOut())
      await until(isReleased, true)
      await context.close()
      await open()
      await openPanel()
      await button('Голосом').click()
      await button('Удалить запись').waitFor()
      api.summary = summaryOf({ unread: 0, person: 'u2' })
      await page.evaluate(() => (window as unknown as { signal: () => Promise<void> }).signal())
      await until(isReleased, true)
    })

    test('leaving asks while a recording runs or waits', async () => {
      await open()
      await openPanel()
      const asks = () =>
        page.evaluate(() => {
          const event = new Event('beforeunload', { cancelable: true })
          window.dispatchEvent(event)
          return event.defaultPrevented
        })
      await button('Голосом').click()
      await button('Удалить запись').waitFor()
      await until(asks, true)
      await button('Удалить запись').click()
      await until(asks, false)
      await keptRecording()
      expect(await asks()).toBe(true)
      await button(/^Удалить запись 0:0\d$/u).click()
      await until(asks, false)
    })
  }

  test.each(['light', 'dark'] as const)(
    'axe finds nothing with files, a recording, what is on its way and a sent message, %s',
    async (colorScheme) => {
      await open('/transactions', { colorScheme })
      await openPanel()
      if (records) {
        await button('Голосом').click()
        await button('Удалить запись').waitFor()
        expect(await violations()).toEqual([])
        await unplug()
        await main().locator('[data-voice-player]').waitFor()
      }
      await drop(field(), [
        ['фото.heic', 'image/heic'],
        ['акт.pdf', 'application/pdf'],
      ])
      await messageOf(1).scrollIntoViewIfNeeded()
      expect(await violations()).toEqual([])
      api.fault = (method, path) => (method === 'POST' && path === MESSAGE ? 'refuse' : undefined)
      await button('Отправить').click()
      await going().getByRole('alert').waitFor()
      expect(await violations()).toEqual([])
      await messageOf(1).getByRole('list', { name: 'Картинки' }).getByRole('button').first().click()
      await page.getByRole('dialog', { name: /^Картинка/u }).waitFor()
      expect(await violations()).toEqual([])
    },
  )

  test('on a finger’s screen the panel opens without the keyboard; above the keyboard stand the field and its button', async () => {
    /* An iPhone held sideways: its keyboard leaves 163 px of the screen, and the window is as tall as that (`/defaults`). */
    await open('/transactions', { viewport: { width: 874, height: 402 }, hasTouch: true, isMobile: true })
    await page.locator('[data-slot=toggle]:visible').first().click()
    await page.getByRole('dialog').first().locator('[data-voice-line=say]').click()
    await field().waitFor()
    await still()
    expect(await page.evaluate(() => document.activeElement?.matches('input, textarea'))).toBe(false)
    const keyboard = (height: string) =>
      page.evaluate((value) => document.documentElement.style.setProperty('--view-h', value), height)
    const bottom = async (locator: Locator): Promise<number> => {
      const box = (await locator.boundingBox())!
      return box.y + box.height
    }
    /* A late event of the browser's own writes the height of the whole screen back. */
    await until(async () => {
      await keyboard('163px')
      return (await bottom(field())) <= 163
    }, true)
    expect(await bottom(field())).toBeLessThanOrEqual(163)
    expect(await bottom(button(records ? 'Голосом' : 'Отправить'))).toBeLessThanOrEqual(163)
    /* The feed keeps a strip above them. */
    expect((await panel().locator('[data-voice-scroller]').boundingBox())!.height).toBeGreaterThan(30)
    if (records) {
      /* The press is made with the keyboard away: a window that moves under a headless pointer loses the click. */
      await keyboard('100dvh')
      await button('Голосом').click()
      await button('Удалить запись').waitFor()
      await keyboard('163px')
      expect(await bottom(button('Отправить'))).toBeLessThanOrEqual(163)
    }
  })

  if (records) {
    test('while the browser asks for the microphone, only the pressed button waits', async () => {
      await open('/transactions', {
        init: () => {
          navigator.mediaDevices.getUserMedia = () => new Promise(() => {})
        },
      })
      await openPanel()
      await button('Голосом').click()
      const spinning = panel().locator('button:has(.animate-spin)')
      await until(
        () => spinning.evaluateAll((all) => all.map((element) => element.getAttribute('aria-label'))),
        ['Голосом'],
      )
      expect(await button('Голосом').isDisabled()).toBe(true)
    })
  }

  test.each([390, 320])('at %i px nothing runs off the side: files, the recording, a sent message', async (width) => {
    await open('/transactions', { viewport: { width, height: 700 }, hasTouch: true, isMobile: true })
    await page.locator('[data-slot=toggle]:visible').first().click()
    await page.getByRole('dialog').first().locator('[data-voice-line=say]').click()
    await field().waitFor()
    if (records) {
      await speak()
      expect((await button('Отправить').boundingBox())!.x).toBeLessThan(width)
      await unplug()
      await main().locator('[data-voice-player]').waitFor()
    }
    await drop(field(), [['Накладные за декабрь по всем складам и контрагентам.xlsx', '']])
    await messageOf(1).scrollIntoViewIfNeeded()
    const overflowing = await panel().evaluate((element) =>
      [...element.querySelectorAll('*')]
        .filter((child) => child.getBoundingClientRect().right > window.innerWidth + 0.5)
        .map((child) => child.outerHTML.slice(0, 120)),
    )
    expect(overflowing).toEqual([])
  })
})

test('a missing chunk does not reload a tab that holds something unsent', async () => {
  const { fetch: original } = globalThis
  globalThis.fetch = Object.assign(async () => new Response('', { status: 200 }), original)
  let isHeld = true
  let reloads = 0
  const guard = createChunkGuard({
    buildId: 'a',
    entryUrl: undefined,
    retried: false,
    isLeaving: () => false,
    isHeld: () => isHeld,
    reload: () => (reloads += 1),
    report: () => {},
  })
  const failed = () =>
    guard.navigationFailed(
      new TypeError('Failed to fetch dynamically imported module: https://example.com/_nuxt/a.js'),
      'https://example.com/updates',
      () => true,
    )
  try {
    expect(await failed()).toBe(true)
    expect(reloads).toBe(0)
    isHeld = false
    expect(await failed()).toBe(false)
    expect(reloads).toBe(1)
  } finally {
    globalThis.fetch = original
  }
})
