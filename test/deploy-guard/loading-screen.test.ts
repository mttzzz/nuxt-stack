import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Browser, chromium, firefox, webkit } from 'playwright-core'

import { assetWith, buildFixture, openApp, startDev, startUpstream, until, type Upstream } from './helpers/app.ts'
import { openTab, type Tab } from './helpers/tab.ts'

/* Экран, пока приложение не смонтировано: прод-сборка в настоящем браузере и `nuxt dev`. `GUARD_BROWSER=firefox|webkit` — в другом движке:
   когда показать страницу впервые, каждый решает сам. */

setDefaultTimeout(60_000)

const engine = { chromium, firefox, webkit }[process.env.GUARD_BROWSER ?? 'chromium']!
let browser: Browser
let upstream: Upstream
let entryFile: string
let homeChunk: string
const cleanups: (() => unknown)[] = []

beforeAll(async () => {
  await buildFixture('loading')
  entryFile = assetWith('chunk-reload:attempts')
  homeChunk = assetWith('show link')
  ;[browser, upstream] = await Promise.all([engine.launch(), startUpstream(false)])
})

afterAll(async () => {
  await Promise.all([browser?.close(), upstream?.stop()])
})

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
})

async function visit(): Promise<Tab> {
  const app = openApp(upstream)
  const tab = await openTab(browser, app)
  cleanups.push(() => tab.page.context().close(), app.stop)
  return tab
}

const loading = (tab: Tab) => tab.page.getByRole('status', { name: 'Загрузка' })
const dots = (tab: Tab) => loading(tab).locator('i')
const slowText = (tab: Tab) => loading(tab).getByText('Загрузка идёт дольше обычного. Подождите или обновите страницу.')
const home = (tab: Tab) => tab.page.getByTestId('home')

interface Sample {
  /** Сколько экран прожил, мс. */
  at: number
  isShown: boolean
}

/** Записывает в `samples` каждый кадр с экраном загрузки. Пока браузер страницу не показывает, кадров нет. */
async function sampleFrames(tab: Tab): Promise<void> {
  await tab.page.addInitScript(() => {
    const samples: Sample[] = []
    Object.assign(globalThis, { samples })
    const look = (): void => {
      const row = document.querySelector('[data-sdg-loading] div')
      if (row !== null) {
        const at = Number(row.getAnimations()[0]?.currentTime)
        samples.push({ at, isShown: getComputedStyle(row).visibility !== 'hidden' })
      }
      requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })
}

const isPainted = (tab: Tab): Promise<unknown> =>
  tab.page.waitForFunction('samples.length > 2', undefined, { polling: 50, timeout: 10_000 })

/** Вкладка, в которой entry ещё едет. */
async function openSlow(tab: Tab, path = '/'): Promise<void> {
  const entry = await tab.hold(entryFile)
  await tab.open(path)
  await entry.requested()
  await loading(tab).waitFor()
}

/* Время экрана — это время его анимаций. Тест его переводит: ждать восемь секунд незачем, а «до 0,6 с» занятая машина и не покажет. */
async function moveTo(tab: Tab, ms: number): Promise<{ dots: boolean; text: boolean }> {
  await tab.page.evaluate((time) => {
    for (const animation of document.getAnimations()) {
      animation.pause()
      animation.currentTime = time
    }
  }, ms)
  return { dots: await dots(tab).first().isVisible(), text: await slowText(tab).isVisible() }
}

const opacityOfDot = (tab: Tab): Promise<string> =>
  dots(tab)
    .first()
    .evaluate((node) => getComputedStyle(node).opacity)

/** Класс темы на <html> раньше всех скриптов страницы: так его ставит @nuxtjs/color-mode. */
async function setThemeClass(tab: Tab, name: string): Promise<void> {
  await tab.page.addInitScript((theme) => {
    const { documentElement: html } = document
    if (html !== null) {
      html.className = theme
      return
    }
    new MutationObserver((_records, observer) => {
      observer.disconnect()
      document.documentElement.className = theme
    }).observe(document, { childList: true })
  }, name)
}

async function shellOf(build: string, env: Record<string, string>): Promise<string> {
  await buildFixture(build, env)
  const server = await startUpstream(false)
  cleanups.push(server.stop)
  return (await fetch(server.url)).text()
}

describe('приложение ещё едет', () => {
  test('сначала один фон, с 0,6 с — точки, с восьмой секунды под ними текст, и ссылка в нём обновляет эту же страницу', async () => {
    const tab = await visit()
    await openSlow(tab, '/about?x=1')

    expect(await moveTo(tab, 0)).toEqual({ dots: false, text: false })
    expect(await moveTo(tab, 599)).toEqual({ dots: false, text: false })
    expect(await moveTo(tab, 900)).toEqual({ dots: true, text: false })
    expect(await moveTo(tab, 7999)).toEqual({ dots: true, text: false })
    expect(await moveTo(tab, 8300)).toEqual({ dots: true, text: true })

    const [dot, text] = await Promise.all([dots(tab).first().boundingBox(), slowText(tab).boundingBox()])
    expect(text!.y).toBeGreaterThan(dot!.y + dot!.height)
    expect(await loading(tab).getAttribute('aria-busy')).toBe('true')
    expect(await slowText(tab).evaluate((node) => getComputedStyle(node).fontFamily)).toMatch(/^"?Example Sans"?, /u)

    await loading(tab).getByRole('link', { name: 'обновите страницу' }).click()
    await until(() => tab.documents.length === 2, 'страница не обновилась')
    expect(tab.documents[1]).toBe('/about?x=1')
  })

  test('точки мигают, а если просили меньше движения — нет; появляются и тогда не сразу', async () => {
    const tab = await visit()
    await openSlow(tab)
    await moveTo(tab, 1400)
    const dim = await opacityOfDot(tab)
    await moveTo(tab, 1680)
    expect(Number(await opacityOfDot(tab))).toBeGreaterThan(Number(dim))

    await tab.page.emulateMedia({ reducedMotion: 'reduce' })
    expect(await moveTo(tab, 599)).toEqual({ dots: false, text: false })
    expect(await moveTo(tab, 1400)).toEqual({ dots: true, text: false })
    const still = await opacityOfDot(tab)
    await moveTo(tab, 1680)
    expect(await opacityOfDot(tab)).toBe(still)
  })

  /* Веб-шрифт задерживает первый показ страницы только в WebKit: без холста в экране этот тест падает лишь там. */
  test('веб-шрифт проекта завис → экран всё равно показан', async () => {
    const tab = await visit()
    await sampleFrames(tab)
    await tab.page.route('**/files/example-sans.woff2', () => {
      /* Ответа не будет. */
    })
    await openSlow(tab)
    await isPainted(tab)
  })

  const LIGHT = { bg: 'rgb(255, 255, 255)', accent: 'rgb(0, 103, 185)', muted: 'rgb(82, 82, 82)' }
  const DARK = { bg: 'rgb(11, 18, 32)', accent: 'rgb(237, 237, 237)', muted: 'rgb(163, 163, 163)' }

  /* Экран guard выбирает тему скриптом, этот — стилями: разойдись они, цвета сменились бы посреди загрузки. */
  test.each([
    ['система светлая', 'light', '', LIGHT],
    ['система тёмная', 'dark', '', DARK],
    ['класс light на тёмной системе', 'dark', 'light', LIGHT],
    ['класс dark на светлой системе', 'light', 'app dark', DARK],
    ['оба класса', 'dark', 'dark light', LIGHT],
  ] as const)(
    'цвета темы — те же, что у экрана «Страница не загрузилась», который его закрывает: %s',
    async (_name, colorScheme, className, colors) => {
      const tab = await visit()
      await tab.page.emulateMedia({ colorScheme })
      await setThemeClass(tab, className)
      await tab.drop(entryFile)
      await tab.open('/')
      const failed = tab.page.getByRole('dialog', { name: 'Страница не загрузилась' })
      await failed.waitFor()

      const look = await loading(tab).evaluate((node) => ({
        bg: getComputedStyle(node).backgroundColor,
        accent: getComputedStyle(node.querySelector('i')!).backgroundColor,
        muted: getComputedStyle(node.querySelector('a')!).color,
      }))
      expect(look).toEqual(colors)
      const guard = await failed.evaluate((node) => ({
        bg: getComputedStyle(node).backgroundColor,
        accent: getComputedStyle(node.querySelector('h1')!).color,
        isOnTop: node.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2)),
      }))
      expect(guard).toEqual({ bg: colors.bg, accent: colors.accent, isOnTop: true })
    },
  )

  test('браузер без import maps → его экран тоже сверху', async () => {
    const tab = await visit()
    await tab.page.addInitScript(() => {
      HTMLScriptElement.supports = () => false
    })
    await tab.open('/')
    const outdated = tab.page.getByRole('dialog', { name: /устарел/ })
    await outdated.waitFor()

    expect(await loading(tab).count()).toBe(1)
    const isOnTop = await outdated.evaluate((node) =>
      node.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2)),
    )
    expect(isOnTop).toBe(true)
  })
})

describe('приложение на месте', () => {
  test('быстрая загрузка: ни в одном кадре не было ничего, кроме фона, и экрана больше нет', async () => {
    const tab = await visit()
    await sampleFrames(tab)
    /* Без задержки entry мог бы успеть раньше первого кадра, и проверять было бы нечего. */
    await tab.page.route(`**/_nuxt/${entryFile}`, async (route) => {
      await isPainted(tab)
      await route.continue()
    })
    await tab.open('/')
    await home(tab).waitFor()

    const samples = await tab.page.evaluate<Sample[]>('samples')
    expect(samples.length).toBeGreaterThan(2)
    expect(samples.filter(({ at, isShown }) => isShown && at < 600)).toEqual([])
    expect(await loading(tab).count()).toBe(0)
  })

  test('чанк страницы не пришёл, помог автоповтор → экрана тоже нет', async () => {
    const tab = await visit()
    await tab.page.route(`**/_nuxt/${homeChunk}`, (route) =>
      tab.documents.length > 1 ? route.continue() : route.abort(),
    )
    await tab.open('/')
    await home(tab).waitFor()

    expect(tab.documents).toEqual(['/', '/?sdg-retry=chunk'])
    expect(await loading(tab).count()).toBe(0)
  })
})

/* Сборки этого блока меняют «текущую» сборку помощников, поэтому он последний. */
describe('свой экран проекта главнее', () => {
  const OWN = '<p>экран проекта</p>'

  /** Слой Nuxt во временном каталоге: шаблон проекта ищут и в слоях. */
  async function createLayer(): Promise<{ dir: string; addTemplate: () => Promise<unknown> }> {
    const dir = await mkdtemp(join(tmpdir(), 'nuxt-stack-layer-'))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    await Promise.all([mkdir(join(dir, 'app')), Bun.write(join(dir, 'nuxt.config.ts'), 'export default {}\n')])
    return { dir, addTemplate: () => Bun.write(join(dir, 'app/spa-loading-template.html'), OWN) }
  }

  test('app/spa-loading-template.html в любом слое', async () => {
    const layer = await createLayer()
    await layer.addTemplate()
    const html = await shellOf('loading-own', { FIXTURE_LAYER: layer.dir })

    expect(html).toContain(OWN)
    expect(html).not.toContain('data-sdg-loading')
  })

  test('spaLoadingTemplate: false — страница остаётся пустой', async () => {
    const html = await shellOf('loading-blank', { FIXTURE_BLANK: '1' })

    expect(html).toContain('<div id="__nuxt"></div>')
    expect(html).not.toContain('data-sdg-loading')
  })

  test('nuxt dev: экран пакета есть и там, а свой, заведённый на ходу, встаёт на его место', async () => {
    const layer = await createLayer()
    const dev = await startDev({ FIXTURE_BUILD: 'loading-dev', FIXTURE_LAYER: layer.dir })
    cleanups.push(dev.stop)
    const shell = async (): Promise<string> => (await fetch(dev.url).catch(() => undefined))?.text() ?? ''
    expect(await shell()).toContain('data-sdg-loading')

    await layer.addTemplate()
    await until(async () => (await shell()).includes(OWN), 'nuxt dev не увидел шаблон проекта', 40_000)
    expect(await shell()).not.toContain('data-sdg-loading')
  })
})
