import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'

import { tintOf } from '../../src/avatars/names.ts'
import { LARGE, UPLOAD_MAX_BYTES } from '../../src/avatars/types.ts'
import { OWN_VISIT } from '../../src/people/visit.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { startTabStand, type TabStand, type Upload } from './tab.stand.ts'

/* The picture, the block and the window in a production build of a portal. Pictures are drawn here, and what the tab sends is opened and
   looked at pixel by pixel. */
setDefaultTimeout(120_000)

let stand: TabStand

beforeAll(async () => {
  stand = await startTabStand()
}, 600_000)
afterAll(() => stand.stop())

/** `gradient`: red grows to the right and green downwards, so a pixel tells where in the picture it is from. */
type Kind = 'gradient' | 'noise' | 'halves' | 'hole' | 'face'

/* Every canvas of the page is remembered by its largest size, the big ones themselves too: Safari gives no canvas beyond 16.7 million
   pixels, and counts the memory of all of them. Object URLs not yet revoked are kept. */
const WATCH_CANVAS = `
  globalThis.largestCanvas = 0
  globalThis.bigCanvases = new Set()
  globalThis.heldUrls = new Set()
  const { createObjectURL, revokeObjectURL } = URL
  URL.createObjectURL = (of) => {
    const url = createObjectURL.call(URL, of)
    globalThis.heldUrls.add(url)
    return url
  }
  URL.revokeObjectURL = (url) => {
    globalThis.heldUrls.delete(url)
    revokeObjectURL.call(URL, url)
  }
  for (const side of ['width', 'height']) {
    const own = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, side)
    Object.defineProperty(HTMLCanvasElement.prototype, side, {
      ...own,
      set(value) {
        own.set.call(this, value)
        globalThis.largestCanvas = Math.max(globalThis.largestCanvas, this.width * this.height)
        if (this.width * this.height > 1_000_000) globalThis.bigCanvases.add(this)
      },
    })
  }
`
/* As Safari: asked for WebP, the canvas answers PNG. */
const NO_WEBP = `
  const toBlob = HTMLCanvasElement.prototype.toBlob
  HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
    toBlob.call(this, done, type === 'image/webp' ? 'image/png' : type, quality)
  }
`

/* EXIF with nothing but the orientation, right after the start of a JPEG. */
const withOrientation = (jpeg: Buffer, orientation: number): Buffer =>
  Buffer.concat([
    jpeg.subarray(0, 2),
    Buffer.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8]),
    Buffer.from([0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]),
    jpeg.subarray(2),
  ])

const rgb = (hex: string): string =>
  `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')})`

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  let context: BrowserContext
  let page: Page
  let failures: string[]

  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    await context.close()
    expect(failures).toEqual([])
  })

  interface Open extends BrowserContextOptions {
    /** Scripts of the page before its own. */
    before?: string[]
    /** Set on the stand before the page opens. */
    stand?: () => void
  }
  async function open(path = '/profile', { before = [], stand: prepare, ...options }: Open = {}): Promise<void> {
    stand.reset()
    prepare?.()
    failures = []
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: 'ru-RU',
      colorScheme: 'light',
      ...options,
    })
    for (const content of before) await context.addInitScript(content)
    page = await context.newPage()
    page.on('pageerror', (error) => failures.push(error.message))
    await page.goto(`${stand.origin}${path}`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { level: 1 }).waitFor()
  }

  const block = (): Locator => page.locator('[data-nuxt-stack-avatar-edit]')
  const picker = (): Locator => block().locator('input[type=file]')
  const dialog = (): Locator => page.getByRole('dialog')
  const stage = (): Locator => dialog().getByRole('application', { name: 'Кадрирование фото' })
  const save = (): Locator => dialog().getByRole('button', { name: 'Сохранить' })
  const alert = (): Locator => dialog().getByRole('alert')
  const button = (inside: Locator, label: string): Locator => inside.getByRole('button', { name: label, exact: true })
  const frames = (): Promise<unknown> =>
    page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const still = async (): Promise<void> => {
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
          .map((animation) => animation.finished.catch(() => {})),
      ),
    )
    await frames()
  }
  async function until(read: () => unknown, expected: unknown): Promise<void> {
    for (let attempt = 0; attempt < 100 && !Bun.deepEquals(await read(), expected); attempt += 1)
      await page.waitForTimeout(50)
    expect(await read()).toEqual(expected)
  }
  const saved = (): Promise<unknown> => page.evaluate(() => Reflect.get(globalThis, 'saved'))
  const refetches = (): Promise<number> =>
    page.evaluate(() => {
      /* Counted by the session plugin of the fixture. */
      const counted: { count: number } = Reflect.get(globalThis, 'refetches')
      return counted.count
    })

  async function draw(kind: Kind, width: number, height: number, type = 'image/png'): Promise<Buffer> {
    const base64 = await page.evaluate(
      async ([what, w0, h0, mime]) => {
        const sheet = Object.assign(document.createElement('canvas'), { width: w0, height: h0 })
        const pen = sheet.getContext('2d')!
        const fill = (color: string, x = 0, y = 0, w = w0, h = h0): void => {
          pen.fillStyle = color
          pen.fillRect(x, y, w, h)
        }
        const disc = (color: string, x: number, y: number, radius: number): void => {
          pen.fillStyle = color
          pen.beginPath()
          pen.arc(x, y, radius, 0, Math.PI * 2)
          pen.fill()
        }
        if (what === 'gradient') {
          fill('rgb(0,0,128)')
          pen.globalCompositeOperation = 'lighter'
          for (const [to, color] of [
            [[w0, 0], 'rgb(255,0,0)'],
            [[0, h0], 'rgb(0,255,0)'],
          ] as const) {
            const along = pen.createLinearGradient(0, 0, to[0], to[1])
            along.addColorStop(0, 'rgb(0,0,0)')
            along.addColorStop(1, color)
            pen.fillStyle = along
            pen.fillRect(0, 0, w0, h0)
          }
        } else if (what === 'noise') {
          const data = pen.createImageData(w0, h0)
          for (let at = 0; at < data.data.length; at += 1) data.data[at] = at % 4 === 3 ? 255 : Math.random() * 256
          pen.putImageData(data, 0, 0)
        } else if (what === 'halves') {
          fill('rgb(255,0,0)', 0, 0, w0 / 2)
          fill('rgb(0,0,255)', w0 / 2, 0, w0 / 2)
        } else if (what === 'hole') {
          disc('rgb(255,0,0)', w0 / 2, h0 / 2, Math.min(w0, h0) / 4)
        } else {
          const side = Math.min(w0, h0)
          fill('#9db8bd')
          disc('#2f4858', w0 / 2, h0 * 1.12, side * 0.45)
          disc('#4a2f23', w0 / 2, h0 * 0.42, side * 0.27)
          disc('#eec19c', w0 / 2, h0 * 0.49, side * 0.23)
          for (const x of [-0.08, 0.08]) disc('#2b2b2b', w0 / 2 + x * side, h0 * 0.46, side * 0.022)
        }
        const blob = await new Promise<Blob>((resolve) => sheet.toBlob((made) => resolve(made!), mime, 0.92))
        const url = await new Promise<string>((resolve) => {
          const reader = new FileReader()
          reader.addEventListener('load', () => resolve(reader.result as string))
          reader.readAsDataURL(blob)
        })
        return url.slice(url.indexOf(',') + 1)
      },
      [kind, width, height, type] as const,
    )
    return Buffer.from(base64, 'base64')
  }

  async function choose(buffer: Buffer, fileName = 'photo.png', mimeType = 'image/png'): Promise<void> {
    await picker().setInputFiles({ name: fileName, mimeType, buffer })
  }
  async function crop(buffer: Buffer, fileName?: string, mimeType?: string): Promise<void> {
    await choose(buffer, fileName, mimeType)
    await stage().waitFor()
    await still()
  }

  /** A file dropped or pasted, as the browser hands it over. */
  async function hand(how: 'drop' | 'paste', target: Locator, buffer: Buffer, fileName = 'photo.png'): Promise<void> {
    await target.evaluate(
      (element, [way, base64, named]) => {
        const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))
        const data = new DataTransfer()
        data.items.add(new File([bytes], named, { type: 'image/png' }))
        const init = { bubbles: true, cancelable: true }
        element.dispatchEvent(
          way === 'drop'
            ? new DragEvent('drop', { ...init, dataTransfer: data })
            : new ClipboardEvent('paste', { ...init, clipboardData: data }),
        )
      },
      [how, buffer.toString('base64'), fileName] as const,
    )
  }

  /** The pixels of a sent picture at places given as parts of its side, and its size. */
  const opened = (upload: Pick<Upload, 'body' | 'type'>, places: [number, number][]) =>
    page.evaluate(
      async ([base64, mime, at]) => {
        const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))
        const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }))
        const sheet = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height })
        const pen = sheet.getContext('2d')!
        pen.drawImage(bitmap, 0, 0)
        return {
          width: bitmap.width,
          height: bitmap.height,
          pixels: at.map(([x, y]) => [
            ...pen.getImageData(
              Math.min(Math.floor(x * bitmap.width), bitmap.width - 1),
              Math.min(Math.floor(y * bitmap.height), bitmap.height - 1),
              1,
              1,
            ).data,
          ]),
        }
      },
      [upload.body.toString('base64'), upload.type!, places] as const,
    )

  /** The stage at places given from the middle of the circle, in parts of its diameter. */
  const look = async (places: [number, number][]): Promise<number[][]> => {
    await frames()
    return stage().evaluate((element, at) => {
      const canvas = element.querySelector('canvas')!
      const circle = element.querySelector('[data-avatar-circle]')!.getBoundingClientRect()
      const box = canvas.getBoundingClientRect()
      const ratio = canvas.width / box.width
      const pen = canvas.getContext('2d')!
      return at.map(([x, y]) => [
        ...pen.getImageData(
          Math.round((circle.left + circle.width * (0.5 + x) - box.left) * ratio),
          Math.round((circle.top + circle.height * (0.5 + y) - box.top) * ratio),
          1,
          1,
        ).data,
      ])
    }, places)
  }
  /** Of a `gradient` on the stage: the middle of the circle and its diameter, in parts of the picture's width and height. */
  async function view(): Promise<{ x: number; y: number; across: number }> {
    const [middle, left, right] = await look([
      [0, 0],
      [-0.45, 0],
      [0.45, 0],
    ])
    return { x: middle![0]! / 255, y: middle![1]! / 255, across: (right![0]! - left![0]!) / 255 / 0.9 }
  }
  /* The whole rim of the circle shows the picture, not the ground behind it. */
  async function expectFilled(): Promise<void> {
    const rim = Array.from({ length: 32 }, (_, at): [number, number] => [
      0.49 * Math.cos((at * Math.PI) / 16),
      0.49 * Math.sin((at * Math.PI) / 16),
    ])
    for (const [, , blue, alpha] of await look(rim)) {
      expect(alpha).toBe(255)
      expect(Math.abs(blue! - 128)).toBeLessThan(12)
    }
  }
  const center = async (): Promise<{ x: number; y: number; diameter: number }> => {
    const box = (await stage().locator('[data-avatar-circle]').boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, diameter: box.width }
  }
  async function drag(dx: number, dy: number): Promise<void> {
    const { x, y } = await center()
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 8 })
    await page.mouse.up()
  }

  describe('the block', () => {
    test('asks for a file, and only then the window comes', async () => {
      await open()
      /* Read again with the listener on: the scripts the page runs. A prefetch that Nuxt adds for a lazy part is not one of them. */
      const scripts: Promise<string>[] = []
      context.on('response', (response) => {
        if (response.request().resourceType() === 'script') scripts.push(response.text().catch(() => ''))
      })
      await page.reload()
      await block().getByRole('button', { name: 'Загрузить фото' }).waitFor()
      await page.waitForLoadState('networkidle')
      const first = await Promise.all(scripts)
      expect(first.length).toBeGreaterThan(0)
      expect(first.some((text) => text.includes('Так увидят'))).toBe(false)
      expect(await block().getByRole('button', { name: 'Убрать фото' }).count()).toBe(0)
      expect(await block().locator('[data-slot=fallback]').textContent()).toBe('АК')

      const asked = page.waitForEvent('filechooser')
      await block().getByRole('button', { name: 'Загрузить фото' }).click()
      const chooser = await asked
      expect(await chooser.element().getAttribute('accept')).toBe('image/jpeg,image/png,image/webp')
      await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: await draw('face', 800, 600) })
      await stage().waitFor()
      expect(await dialog().getByRole('heading').textContent()).toBe('Ваше фото')
      expect((await Promise.all(scripts)).some((text) => text.includes('Так увидят'))).toBe(true)
    })

    test('says in words when the window does not come', async () => {
      await open('/profile?image=/pictures/elsewhere.png')
      await block().getByRole('button', { name: 'Изменить фото' }).waitFor()
      await page.waitForLoadState('networkidle')
      await page.route('**/_nuxt/**', (route) => route.abort('connectionreset'))
      await block().getByRole('button', { name: 'Убрать фото' }).click()
      await block().getByRole('alert').filter({ hasText: 'Не открылось: нет связи' }).waitFor()
    })

    test('in an «enter as» visit only shows the picture and says why', async () => {
      await open('/profile?visit&image=/pictures/elsewhere.png')
      await block().getByText(OWN_VISIT).waitFor()
      expect(await block().getByRole('button').count()).toBe(0)
      await hand('drop', block(), await draw('face', 200, 200))
      await frames()
      expect(await dialog().count()).toBe(0)
    })

    test('takes a dropped file', async () => {
      await open()
      await hand('drop', block(), await draw('face', 400, 400))
      await stage().waitFor()
    })
  })

  describe('saving', () => {
    test('sends a square of at most 512 px and shows it at once', async () => {
      await open()
      await crop(await draw('noise', 1024, 900))
      await save().click()
      await dialog().waitFor({ state: 'detached' })
      expect(stand.api.uploads).toHaveLength(1)
      const [upload] = stand.api.uploads
      expect(upload).toMatchObject({ method: 'PUT', path: '/api/avatars/mine' })
      expect(['image/webp', 'image/jpeg']).toContain(upload!.type!)
      /* The type says what the bytes are. */
      expect(upload!.body.subarray(0, 2).toString('latin1')).toBe(upload!.type === 'image/webp' ? 'RI' : '\xff\xd8')
      if (engine === 'chromium') expect(upload!.type).toBe('image/webp')
      expect(upload!.body.length).toBeLessThan(UPLOAD_MAX_BYTES)
      const sent = await opened(upload!, [])
      expect([sent.width, sent.height]).toEqual([LARGE, LARGE])

      const address = (await saved()) as string[]
      expect(address).toHaveLength(1)
      await until(() => block().locator('img').getAttribute('src'), address[0]!)
      await block().getByRole('button', { name: 'Изменить фото' }).waitFor()
      expect(await refetches()).toBe(1)
    })

    test('never enlarges, and says of a picture too small', async () => {
      await open()
      await crop(await draw('face', 300, 200))
      expect(await dialog().getByText('Фото меньше 96 пикселей').count()).toBe(0)
      await save().click()
      await dialog().waitFor({ state: 'detached' })
      expect(await opened(stand.api.uploads[0]!, [])).toMatchObject({ width: 200, height: 200 })

      await crop(await draw('face', 80, 60))
      await dialog().getByText('Фото меньше 96 пикселей').waitFor()
      expect(await dialog().getByRole('slider', { name: 'Масштаб' }).getAttribute('data-disabled')).toBe('')
      await save().click()
      await dialog().waitFor({ state: 'detached' })
      expect(await opened(stand.api.uploads[1]!, [])).toMatchObject({ width: 60, height: 60 })
    })

    test('a transparent picture that ends as JPEG is white, in the previews too', async () => {
      await open('/profile', { before: [NO_WEBP] })
      await crop(await draw('hole', 600, 600))
      const [corner] = await dialog()
        .locator('[data-avatar-preview="64"]')
        .evaluate((canvas: HTMLCanvasElement) => [[...canvas.getContext('2d')!.getImageData(1, 1, 1, 1).data]])
      expect(corner).toEqual([255, 255, 255, 255])
      await save().click()
      await dialog().waitFor({ state: 'detached' })
      const [upload] = stand.api.uploads
      expect(upload!.type).toBe('image/jpeg')
      const { pixels } = await opened(upload!, [
        [0.02, 0.02],
        [0.5, 0.5],
      ])
      for (const part of pixels[0]!.slice(0, 3)) expect(part).toBeGreaterThan(250)
      expect(pixels[1]![0]).toBeGreaterThan(240)
      expect(pixels[1]![1]).toBeLessThan(20)
    })

    test('turns by EXIF once', async () => {
      await open()
      /* Stored as two columns, red and blue; shot with the camera turned: shown as two rows, red above. */
      const turned = withOrientation(await draw('halves', 400, 200, 'image/jpeg'), 6)
      await crop(turned, 'photo.jpg', 'image/jpeg')
      await save().click()
      await dialog().waitFor({ state: 'detached' })
      const { pixels } = await opened(stand.api.uploads[0]!, [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
      ])
      expect(pixels.map(([red, , blue]) => (red! > blue! ? 'red' : 'blue'))).toEqual(['red', 'red', 'blue', 'blue'])
    })

    test('a photo of 48 megapixels stays within the canvas of a phone', async () => {
      await open('/profile', { before: [WATCH_CANVAS] })
      const huge = Buffer.from(
        await new Bun.Image(await draw('face', 800, 600)).resize(8000, 6000).jpeg({ quality: 80 }).bytes(),
      )
      await crop(huge, 'photo.jpg', 'image/jpeg')
      await save().click()
      await dialog().waitFor({ state: 'detached' })
      expect(await opened(stand.api.uploads[0]!, [])).toMatchObject({ width: LARGE, height: LARGE })
      expect(await page.evaluate(() => Reflect.get(globalThis, 'largestCanvas') as number)).toBeLessThan(16_700_000)
      /* The window has gone: the canvas of the photo is empty and its address revoked. */
      await until(
        () =>
          page.evaluate(() => {
            const canvases: Set<HTMLCanvasElement> = Reflect.get(globalThis, 'bigCanvases')
            const urls: Set<string> = Reflect.get(globalThis, 'heldUrls')
            return [canvases.size > 0, [...canvases].filter((canvas) => canvas.width > 0).length, urls.size]
          }),
        [true, 0, 0],
      )
    })

    test('the previews show what is sent', async () => {
      await open()
      await crop(await draw('gradient', 1600, 1200))
      await drag(70, 40)
      await dialog().getByRole('button', { name: 'Приблизить' }).click()
      await frames()
      const preview = await dialog()
        .locator('[data-avatar-preview="64"]')
        .evaluate((canvas: HTMLCanvasElement) => ({
          size: canvas.width,
          data: [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data],
        }))
      await save().click()
      await dialog().waitFor({ state: 'detached' })
      const places: [number, number][] = [
        [0.1, 0.1],
        [0.5, 0.5],
        [0.9, 0.2],
        [0.3, 0.9],
      ]
      const { pixels } = await opened(stand.api.uploads[0]!, places)
      for (const [at, [x, y]] of places.entries()) {
        const from = (Math.floor(y * preview.size) * preview.size + Math.floor(x * preview.size)) * 4
        for (let part = 0; part < 3; part += 1)
          expect(Math.abs(preview.data[from + part]! - pixels[at]![part]!)).toBeLessThan(8)
      }
    })

    test('a second press sends nothing', async () => {
      const release = Promise.withResolvers<void>()
      await open('/profile', { stand: () => (stand.api.answer = () => release.promise) })
      await crop(await draw('face', 400, 400))
      await save().dblclick()
      await save().click({ force: true })
      await until(() => stand.api.uploads.length, 1)
      expect(await save().isDisabled()).toBe(true)
      expect(await dialog().getByRole('button', { name: 'Закрыть' }).isDisabled()).toBe(true)
      await page.keyboard.press('Escape')
      /* Longer than a window takes to leave. */
      await page.waitForTimeout(500)
      expect(await dialog().count()).toBe(1)
      release.resolve()
      await dialog().waitFor({ state: 'detached' })
      expect(stand.api.uploads).toHaveLength(1)
    })

    test('a refusal keeps the window and the crop, and the next press sends it', async () => {
      await open()
      stand.api.answer = () =>
        Response.json(
          { status: 415, message: 'Это не картинка', data: { code: 'UNSUPPORTED_PICTURE' } },
          { status: 415 },
        )
      await crop(await draw('gradient', 1600, 1200))
      await drag(80, 0)
      const before = await view()
      await save().click()
      await alert().filter({ hasText: 'Это не картинка' }).waitFor()
      expect(await view()).toEqual(before)
      expect(await saved()).toEqual([])

      stand.api.answer = undefined
      await page.route('**/api/avatars/mine', (route) => route.abort('connectionreset'), { times: 1 })
      await save().click()
      await alert().filter({ hasText: 'Нет связи, попробуйте ещё раз' }).waitFor()
      expect(await view()).toEqual(before)

      await save().click()
      await dialog().waitFor({ state: 'detached' })
      expect(await saved()).toHaveLength(1)
    })

    test('a server that never answers is given up on', async () => {
      await open()
      await page.clock.install()
      await crop(await draw('face', 400, 400))
      stand.api.answer = () => new Promise<never>(() => {})
      await save().click()
      await until(() => stand.api.uploads.length, 1)
      await page.clock.fastForward(29_000)
      expect(await alert().count()).toBe(0)
      await page.clock.fastForward(2000)
      await alert().filter({ hasText: 'Сервер не отвечает, попробуйте ещё раз' }).waitFor()
      expect(await save().isEnabled()).toBe(true)
    })

    test('the picture of another goes to their address and leaves the session alone', async () => {
      await open('/profile?owner=salon:1&name=Студия')
      await crop(await draw('face', 400, 400))
      expect(await dialog().getByRole('heading').textContent()).toBe('Фото: Студия')
      await save().click()
      await dialog().waitFor({ state: 'detached' })
      expect(stand.api.uploads[0]!.path).toBe('/api/avatars/of/salon%3A1')
      expect(await refetches()).toBe(0)
    })

    test('taking the picture away asks first', async () => {
      await open('/profile?image=/pictures/elsewhere.png')
      await block().getByRole('button', { name: 'Убрать фото' }).click()
      await dialog().getByRole('heading', { name: 'Убрать фото?' }).waitFor()
      await button(dialog(), 'Отмена').click()
      await dialog().waitFor({ state: 'detached' })
      expect(stand.api.uploads).toEqual([])

      await block().getByRole('button', { name: 'Убрать фото' }).click()
      await button(dialog(), 'Убрать').click()
      await dialog().waitFor({ state: 'detached' })
      expect(stand.api.uploads).toMatchObject([{ method: 'DELETE', path: '/api/avatars/mine' }])
      expect(await saved()).toEqual([null])
      await block().getByRole('button', { name: 'Загрузить фото' }).waitFor()
      expect(await block().locator('[data-slot=fallback]').textContent()).toBe('АК')
      expect(await refetches()).toBe(1)
    })

    test('a photo dropped onto the question is framed, and nothing is taken away', async () => {
      await open('/profile?image=/pictures/elsewhere.png')
      await block().getByRole('button', { name: 'Убрать фото' }).click()
      await dialog().getByRole('heading', { name: 'Убрать фото?' }).waitFor()
      await hand('drop', dialog(), await draw('face', 400, 400))
      await stage().waitFor()
      expect(await dialog().getByRole('heading').textContent()).toBe('Ваше фото')
      expect(await button(dialog(), 'Убрать').count()).toBe(0)
      expect(stand.api.uploads).toEqual([])
    })

    test('a new photo in the window has no «Убрать» beside it: that would take the saved one away', async () => {
      await open('/profile?image=/pictures/elsewhere.png')
      await crop(await draw('gradient', 1600, 1200))
      const labels = await dialog().locator('[data-slot=footer]').getByRole('button').allTextContents()
      expect(labels.map((label) => label.trim())).toEqual(['Другое фото', 'Сохранить'])
    })
  })

  describe('choosing', () => {
    test('a drop onto the window and a paste replace the picture', async () => {
      await open()
      await crop(await draw('face', 400, 400))
      await hand('drop', dialog(), await draw('gradient', 1600, 1200))
      await until(async () => Math.round((await view()).across * 100), 75)
      await hand('paste', stage(), await draw('gradient', 1200, 1200))
      await until(async () => Math.round((await view()).across * 100), 100)
    })

    test('words for what the browser cannot open, and another file after them', async () => {
      await open()
      await choose(Buffer.from('not a picture at all'), 'photo.heic', 'image/heic')
      await alert().filter({ hasText: 'Этот браузер не открывает HEIC. Сохраните фото как JPEG' }).waitFor()
      expect(await save().isDisabled()).toBe(true)
      const asked = page.waitForEvent('filechooser')
      await button(dialog(), 'Другое фото').click()
      await (await asked).setFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('broken') })
      await alert().filter({ hasText: 'Не получилось открыть фото' }).waitFor()
      await choose(await draw('face', 400, 400))
      await stage().waitFor()
      expect(await alert().count()).toBe(0)
    })
  })

  describe('the stage', () => {
    test('has the focus once the photo is there, and the question has it on «Отмена»', async () => {
      const focused = () =>
        page.evaluate(() => document.activeElement?.ariaLabel || document.activeElement?.textContent)
      await open('/profile?image=/pictures/elsewhere.png')
      await crop(await draw('face', 400, 800))
      await until(focused, 'Кадрирование фото')
      const ground = await stage().evaluate((element) => getComputedStyle(element).backgroundColor)
      await page.evaluate(() => document.documentElement.classList.toggle('dark'))
      expect(await stage().evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(ground)
      await page.keyboard.press('Escape')
      await dialog().waitFor({ state: 'detached' })

      await block().getByRole('button', { name: 'Убрать фото' }).click()
      await until(async () => (await focused())?.trim(), 'Отмена')
    })

    test('has a name and says how it is moved', async () => {
      await open()
      await crop(await draw('face', 400, 400))
      const words = await stage().evaluate((element) =>
        element
          .getAttribute('aria-describedby')!
          .split(' ')
          .map((id) => document.querySelector(`#${CSS.escape(id)}`)!.textContent.trim())
          .join(' '),
      )
      expect(words).toContain('мышью или пальцем')
      expect(words).toContain('стрелки двигают фото, плюс и минус меняют масштаб')
    })

    test('a drag moves the picture, and no drag empties the circle', async () => {
      await open()
      await crop(await draw('gradient', 1600, 1200))
      const start = await view()
      expect(start.x).toBeCloseTo(0.5, 1)
      const { diameter } = await center()
      await drag(diameter / 8, 0)
      /* The square is 1200 px of the picture: an eighth of the circle is 150 of its 1600. */
      expect((await view()).x).toBeCloseTo(0.5 - 150 / 1600, 1)
      await expectFilled()
      for (const [dx, dy] of [
        [2000, 2000],
        [-4000, -4000],
        [4000, 0],
      ] as const) {
        await drag(dx, dy)
        await expectFilled()
      }
      expect((await view()).x).toBeCloseTo(600 / 1600, 1)
    })

    test('the wheel zooms at the pointer, and the page behind stays', async () => {
      await open('/profile?tall')
      await page.evaluate(() => scrollTo(0, 100))
      await crop(await draw('gradient', 1600, 1200))
      const { x, y, diameter } = await center()
      await page.mouse.move(x + diameter * 0.4, y)
      const under = async (): Promise<number> => (await look([[0.4, 0]]))[0]![0]!
      const kept = await under()
      await page.mouse.wheel(0, -200)
      await until(async () => (await view()).across < 0.6, true)
      expect(Math.abs((await under()) - kept)).toBeLessThanOrEqual(3)
      await page.mouse.wheel(0, 100_000)
      await page.mouse.wheel(0, 100_000)
      await until(async () => Math.round((await view()).across * 100), 75)
      await expectFilled()
      expect(await page.evaluate(() => scrollY)).toBe(100)
    })

    test('on a low screen the wheel over the stage does not scroll the window', async () => {
      await open('/profile', { viewport: { width: 390, height: 420 } })
      await crop(await draw('gradient', 1600, 1200))
      const body = dialog().locator('[data-slot=body]')
      expect(await body.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
      const { x, y } = await center()
      await page.mouse.move(x, y)
      await page.mouse.wheel(0, -200)
      await until(async () => (await view()).across < 0.6, true)
      /* Turned down: the picture goes away from the eye, the window would go down. */
      await page.mouse.wheel(0, 200)
      await until(async () => (await view()).across > 0.7, true)
      /* A wheel scrolls a moment after it is turned. */
      await page.waitForTimeout(300)
      expect(await body.evaluate((element) => element.scrollTop)).toBe(0)
    })

    test('the slider and its buttons zoom between the whole and an eighth', async () => {
      await open()
      await crop(await draw('gradient', 1600, 1200))
      const slider = dialog().getByRole('slider', { name: 'Масштаб' })
      await dialog().getByRole('button', { name: 'Приблизить' }).click()
      expect((await view()).across).toBeCloseTo(0.75 / 1.2, 1)
      await dialog().getByRole('button', { name: 'Отдалить' }).click()
      expect((await view()).across).toBeCloseTo(0.75, 1)
      await slider.focus()
      await page.keyboard.press('End')
      await until(async () => Math.round((await view()).across * 20), Math.round((150 / 1600) * 20))
      expect(await slider.getAttribute('aria-valuenow')).toBe('100')
      await expectFilled()
      await page.keyboard.press('Home')
      await until(async () => Math.round((await view()).across * 100), 75)
    })

    test('arrows move and plus and minus zoom', async () => {
      await open()
      await crop(await draw('gradient', 1600, 1200))
      await stage().focus()
      await page.keyboard.press('+')
      await page.keyboard.press('+')
      await page.keyboard.press('=')
      const zoomed = await view()
      expect(zoomed.across).toBeCloseTo(0.75 / 1.1 ** 3, 1)
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowDown')
      const right = await view()
      expect(right.x).toBeLessThan(zoomed.x)
      expect(right.y).toBeLessThan(zoomed.y)
      await page.keyboard.press('Shift+ArrowLeft')
      expect((await view()).x).toBeGreaterThan(zoomed.x)
      await page.keyboard.press('-')
      expect((await view()).across).toBeCloseTo(0.75 / 1.1 ** 2, 1)
      for (let press = 0; press < 30; press += 1) await page.keyboard.press('ArrowUp')
      await expectFilled()
    })

    test('a finger drags and two pinch, and the page neither scrolls nor zooms', async () => {
      await open('/profile?tall', { viewport: { width: 390, height: 844 }, hasTouch: true })
      await crop(await draw('gradient', 1600, 1200))
      const { x, y } = await center()
      /* Real touches in Chromium; WebKit has no way to send two fingers, the pointer events are made. */
      const session = engine === 'chromium' ? await context.newCDPSession(page) : undefined
      async function fingers(paths: [from: [number, number], to: [number, number]][]): Promise<void> {
        const at = (part: number) =>
          paths.map(([from, to], id) => ({
            id: id + 1,
            x: x + from[0] + (to[0] - from[0]) * part,
            y: y + from[1] + (to[1] - from[1]) * part,
          }))
        const steps = [0, 0.25, 0.5, 0.75, 1]
        if (session) {
          for (const [step, part] of steps.entries())
            await session.send('Input.dispatchTouchEvent', {
              type: step === 0 ? 'touchStart' : 'touchMove',
              touchPoints: at(part),
            })
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
          return
        }
        await stage().evaluate(
          (element, moves) => {
            for (const [step, points] of moves.entries())
              for (const { id, x: clientX, y: clientY } of points)
                element.dispatchEvent(
                  new PointerEvent(step === 0 ? 'pointerdown' : 'pointermove', {
                    pointerId: id,
                    pointerType: 'touch',
                    clientX,
                    clientY,
                    button: step === 0 ? 0 : -1,
                    bubbles: true,
                    cancelable: true,
                  }),
                )
            for (const { id } of moves[0]!)
              element.dispatchEvent(new PointerEvent('pointerup', { pointerId: id, bubbles: true }))
          },
          steps.map((part) => at(part)),
        )
      }

      /* Closer, so that there is room up and down too: a drag along the page's own scroll is what a browser takes away first. */
      await dialog().getByRole('button', { name: 'Приблизить' }).tap()
      await dialog().getByRole('button', { name: 'Приблизить' }).tap()
      const start = await view()
      await fingers([
        [
          [0, 0],
          [30, 60],
        ],
      ])
      await until(async () => {
        const now = await view()
        return now.x < start.x - 0.03 && now.y < start.y - 0.03
      }, true)
      const before = (await view()).across
      await fingers([
        [
          [-30, 0],
          [-90, 0],
        ],
        [
          [30, 0],
          [90, 0],
        ],
      ])
      await until(async () => Math.round(((await view()).across / before) * 20), Math.round(20 / 3))
      await expectFilled()
      await fingers([
        [
          [-90, -40],
          [-5, -2],
        ],
        [
          [90, 40],
          [5, 2],
        ],
      ])
      await expectFilled()
      expect((await view()).across).toBeCloseTo(0.75, 1)
      expect(await page.evaluate(() => [scrollY, visualViewport!.scale])).toEqual([0, 1])
    })

    test('a turned phone and a resized window keep the crop and the circle full', async () => {
      await open('/profile', { viewport: { width: 390, height: 844 } })
      await crop(await draw('gradient', 1600, 1200))
      await dialog().getByRole('button', { name: 'Приблизить' }).click()
      await drag(40, 25)
      const before = await view()
      for (const viewport of [
        { width: 844, height: 390 },
        { width: 320, height: 568 },
        { width: 1280, height: 800 },
      ]) {
        await page.setViewportSize(viewport)
        await still()
        await expectFilled()
        const now = await view()
        expect(now.x).toBeCloseTo(before.x, 1)
        expect(now.y).toBeCloseTo(before.y, 1)
        expect(now.across).toBeCloseTo(before.across, 1)
      }
    })

    test('a pinch beside the stage does not zoom the page while the window is open', async () => {
      await open()
      /* Safari on iOS zooms the page by a pinch whatever `touch-action` says, unless its own gesture events are refused. No other engine
         sends them: they are made here. */
      const refused = (target: Locator): Promise<boolean[]> =>
        target.evaluate((element) =>
          ['gesturestart', 'gesturechange'].map(
            (type) => !element.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })),
          ),
        )
      await crop(await draw('face', 400, 400))
      for (const target of [dialog().getByText('Двигайте фото'), save(), page.locator('[data-slot=overlay]')])
        expect(await refused(target)).toEqual([true, true])
      await dialog().getByRole('button', { name: 'Закрыть' }).click()
      await dialog().waitFor({ state: 'detached' })
      expect(await refused(page.getByRole('heading', { level: 1 }))).toEqual([false, false])
    })

    /* `bar`: the home bar of an iPhone, as the Home Screen app of one lying on its side reports it. */
    test.each([
      { width: 320, height: 568, bar: 0 },
      { width: 568, height: 320, bar: 0 },
      { width: 844, height: 390, bar: 0 },
      { width: 390, height: 844, bar: 0 },
      { width: 874, height: 402, bar: 20 },
    ])('the window fits $width by $height over a home bar of $bar px', async ({ bar, ...viewport }) => {
      await open('/profile?image=/pictures/elsewhere.png', { viewport, hasTouch: true })
      await page.addStyleTag({ content: `:root { --safe-bottom: ${bar}px }` })
      await crop(await draw('face', 1200, 900))
      const overflow = await dialog().evaluate((element) => {
        const box = element.getBoundingClientRect()
        const wide = [...element.querySelectorAll('*:not(.sr-only)')].filter(
          (child) => child.scrollWidth > child.clientWidth + 1 && getComputedStyle(child).overflowX !== 'visible',
        )
        const out = [...element.querySelectorAll('button, [role=slider], [role=application]')].filter((child) => {
          const own = child.getBoundingClientRect()
          return own.left < box.left - 1 || own.right > box.right + 1
        })
        return {
          inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
          wide: wide.map((child) => child.outerHTML.slice(0, 80)),
          out: out.map((child) => child.outerHTML.slice(0, 80)),
        }
      })
      expect(overflow).toEqual({ inside: true, wide: [], out: [] })
      for (const label of ['Другое фото', 'Сохранить'])
        expect(
          await button(dialog(), label).evaluate((element) => element.getBoundingClientRect().bottom),
        ).toBeLessThanOrEqual(viewport.height)
      /* The stage is large enough to work with, and nothing has to be scrolled to. */
      expect((await stage().boundingBox())!.height).toBeGreaterThanOrEqual(120)
      expect(
        await dialog()
          .locator('[data-slot=body]')
          .evaluate((element) => element.scrollHeight - element.clientHeight),
      ).toBeLessThanOrEqual(1)
    })
  })

  describe('a list of fifty', () => {
    const rows = (): Locator => page.locator('[data-person]')
    const avatar = (at: number): Locator => rows().nth(at).locator('[data-slot=root]')
    const face = async (): Promise<Uint8Array<ArrayBuffer>> => {
      const helper = await browser.newPage()
      const made = await helper.evaluate(() => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 96 })
        const pen = canvas.getContext('2d')!
        pen.fillStyle = '#9db8bd'
        pen.fillRect(0, 0, 96, 96)
        return canvas.toDataURL()
      })
      await helper.close()
      return new Uint8Array(Buffer.from(made.slice(made.indexOf(',') + 1), 'base64'))
    }

    test('a name in a line of text stands at the same height with a picture and without', async () => {
      const picture = await face()
      await open('/list?extras', { stand: () => (stand.api.anyPicture = picture) })
      const lines = page.locator('[data-line]')
      await lines.last().locator('[data-loaded]').waitFor()
      const [bare, pictured] = await lines.evaluateAll((all) =>
        all.map((line) => {
          const { top, height } = line.getBoundingClientRect()
          return { height, name: line.querySelector('[data-name]')!.getBoundingClientRect().top - top }
        }),
      )
      expect(pictured).toEqual(bare)
    })

    test('the props for a `UAvatar` drawn by somebody else are the same person', async () => {
      const picture = await face()
      await open('/list?extras', { stand: () => (stand.api.anyPicture = picture) })
      const [initials, image] = await page.getByTestId('props').locator('[data-slot=root]').all()
      expect(await initials!.innerText()).toBe('ИО')
      const colours = await initials!.evaluate((element) => [
        getComputedStyle(element).backgroundColor,
        getComputedStyle(element.querySelector('[data-slot=fallback]')!).color,
      ])
      expect(colours).toEqual([rgb(tintOf('Игорь Орлов')), 'rgb(255, 255, 255)'])
      expect(await image!.locator('img').getAttribute('src')).toMatch(/-96\.webp$/u)
    })

    test('is quiet while pictures come, takes no other place when they do, and says initials when they fail', async () => {
      const release = Promise.withResolvers<void>()
      const picture = await face()
      await open('/list?faces', {
        stand: () => {
          stand.api.anyPicture = picture
          stand.api.hold = release.promise
        },
      })
      await rows().first().waitFor()
      const places = (): Promise<number[]> =>
        rows().evaluateAll((all) =>
          all.flatMap((row) => [...row.querySelectorAll('*')].map((child) => child.getBoundingClientRect().top)),
        )
      const before = await places()
      const ground = await avatar(0).evaluate((element) => getComputedStyle(element).backgroundColor)
      expect(ground).not.toBe(rgb(tintOf('Анна Ковалёва')))
      expect(await avatar(0).textContent()).toBe('')
      const under = (): Promise<string> =>
        avatar(0)
          .locator('img')
          .evaluate((image) => getComputedStyle(image).backgroundColor)
      expect(await under()).toBe('rgba(0, 0, 0, 0)')
      release.resolve()
      await until(
        () =>
          avatar(0)
            .locator('img')
            .evaluate((image: HTMLImageElement) => image.naturalWidth),
        96,
      )
      expect(await places()).toEqual(before)
      expect(await avatar(0).evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(ground)
    })

    test('initials on the person’s tint without a picture and when it does not load', async () => {
      await open('/list?extras')
      const broken = page.locator('[data-testid=broken] [data-slot=root]')
      await broken.filter({ hasText: 'ОС' }).waitFor()
      for (const [target, person] of [
        [avatar(1), 'Дмитрий Сидоров'],
        [broken, 'Ольга Сидорова'],
      ] as const)
        expect(await target.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(rgb(tintOf(person)))
      const letters = avatar(1).locator('[data-slot=fallback]')
      expect(await letters.textContent()).toBe('ДС')
      expect(await letters.evaluate((element) => getComputedStyle(element).color)).toBe('rgb(255, 255, 255)')
    })

    test('lazy pictures are asked for only when near, and the small copy', async () => {
      const picture = await face()
      await open('/list?faces&far', { stand: () => (stand.api.anyPicture = picture) })
      await until(() => stand.api.asked.includes(`/api/avatars/${'0'.repeat(64)}-96.webp`), true)
      await page.waitForLoadState('networkidle')
      const last = `/api/avatars/${(49).toString(16).padStart(64, '0')}-96.webp`
      expect(stand.api.asked.length).toBeLessThanOrEqual(10)
      expect(stand.api.asked).not.toContain(last)
      await rows().last().scrollIntoViewIfNeeded()
      await until(() => stand.api.asked.includes(last), true)
      expect(stand.api.asked.filter((path) => !path.endsWith('-96.webp'))).toEqual([])
    })

    test('a name beside is read once; a picture alone says what it is given', async () => {
      const picture = await face()
      /* The first has a picture, the second initials. */
      await open('/list?shots&extras', { stand: () => (stand.api.anyPicture = picture) })
      for (const at of [0, 1]) {
        const read = await rows().nth(at).ariaSnapshot()
        expect(read.split(at === 0 ? 'Анна Ковалёва' : 'Дмитрий Сидоров')).toHaveLength(2)
        expect(read).not.toMatch(/img|АК|ДС/u)
      }
      await page.getByRole('img', { name: 'Фото: Игорь Орлов' }).waitFor()
    })

    /** The pixels of the 96 px picture of the page as it is seen, with `bytes` for its picture. */
    async function shown(
      bytes: Buffer,
      places: [number, number][],
      colorScheme: 'light' | 'dark',
    ): Promise<number[][]> {
      const path = `/api/avatars/${(1).toString(16).padStart(64, '0')}.webp`
      await open('/list?extras', {
        colorScheme,
        stand: () => stand.api.pictures.set(path, new Uint8Array(bytes)),
      })
      const image = page.locator('[data-testid=px] img')
      await until(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth > 0), true)
      await still()
      const seen = await page.locator('[data-testid=px] [data-slot=root]').screenshot()
      return (await opened({ body: seen, type: 'image/png' }, places)).pixels
    }
    /** A picture of the given size: bands across a clear canvas. */
    async function painted(width: number, height: number, bands: [color: string, y: number, height: number][]) {
      const helper = await browser.newPage()
      const made = await helper.evaluate(
        ([w, h, parts]) => {
          const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h })
          const pen = canvas.getContext('2d')!
          for (const [color, y, tall] of parts) {
            pen.fillStyle = color
            pen.fillRect(0, y, w, tall)
          }
          return canvas.toDataURL()
        },
        [width, height, bands] as const,
      )
      await helper.close()
      return Buffer.from(made.slice(made.indexOf(',') + 1), 'base64')
    }

    test('a tall picture keeps the head', async () => {
      const tall = await painted(100, 300, [
        ['#ff0000', 0, 100],
        ['#00ff00', 100, 100],
        ['#0000ff', 200, 100],
      ])
      const [head, chest] = await shown(
        tall,
        [
          [0.5, 0.15],
          [0.5, 0.85],
        ],
        'light',
      )
      expect(head!.slice(0, 3)).toEqual([255, 0, 0])
      expect(chest!.slice(0, 3)).toEqual([0, 255, 0])
    })

    test('a drawing on white has an edge on a white page', async () => {
      const white = await painted(96, 96, [['#ffffff', 0, 96]])
      const [edge, middle] = await shown(
        white,
        [
          [0.5, 0],
          [0.5, 0.5],
        ],
        'light',
      )
      expect(middle!.slice(0, 3)).toEqual([255, 255, 255])
      expect(edge![0]).toBeLessThan(245)
      /* Initials have their colour for an edge. */
      expect(
        await page
          .locator('[data-testid=px-initials] [data-slot=root]')
          .evaluate((element) => getComputedStyle(element).outlineStyle),
      ).toBe('none')
    })

    test.each(['light', 'dark'] as const)(
      'under a transparent picture it is white, in the %s theme',
      async (scheme) => {
        const clear = await painted(96, 96, [['#ff0000', 40, 16]])
        const [above, middle] = await shown(
          clear,
          [
            [0.5, 0.2],
            [0.5, 0.5],
          ],
          scheme,
        )
        expect(above!.slice(0, 3)).toEqual([255, 255, 255])
        expect(middle!.slice(0, 3)).toEqual([255, 0, 0])
      },
    )

    test('sizes, the theme of the project, a group and a chip', async () => {
      const picture = await face()
      await open('/list?extras', { stand: () => (stand.api.anyPicture = picture) })
      const sizes = await page
        .locator('[data-sizes] > [data-slot=root]')
        .evaluateAll((all) => all.map((element) => element.getBoundingClientRect().width))
      expect(sizes).toEqual([16, 20, 24, 28, 32, 36, 40, 44, 48])
      const px = page.locator('[data-testid=px] img')
      await until(() => px.getAttribute('src'), `/api/avatars/${(1).toString(16).padStart(64, '0')}.webp`)
      expect((await px.boundingBox())!.width).toBe(96)
      const initials = page.locator('[data-testid=px-initials] [data-slot=root]')
      expect((await initials.boundingBox())!.width).toBe(64)
      expect(await initials.evaluate((element) => getComputedStyle(element).fontSize)).toBe('26px')
      expect(await page.locator('[data-slot=root].fixture-themed').count()).toBeGreaterThan(50)
      const group = page.getByTestId('group')
      expect(await group.locator('[data-slot=base]').evaluateAll((all) => all.map((one) => one.textContent))).toEqual([
        '+2',
        'МП',
        'ДС',
        'АК',
      ])
      expect((await group.locator('[data-slot=base]').last().boundingBox())!.width).toBe(40)
      expect(await page.getByTestId('chip').locator('[data-slot=fallback]').textContent()).toBe('ИО')
      expect((await page.locator('[data-testid=chip] > *').boundingBox())!.width).toBe(32)
      expect(await page.locator('[data-testid=email]').textContent()).toBe('IP')
      expect(await page.locator('[data-testid=nameless] svg').count()).toBe(1)
      await until(() => page.locator('[data-testid=elsewhere] img').getAttribute('src'), '/pictures/elsewhere.png')
    })
  })
})
