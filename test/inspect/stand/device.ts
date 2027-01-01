/* A STAND-IN FOR THE PHONE where there is no Mac: a page of Chromium with a status bar above it, a keyboard drawn over it and a turn by a new
   size. It knows nothing of what iOS itself does to a page: that is seen on the simulator only. */
import type { Browser, Page } from '@playwright/test'

import type { Driver, Orientation } from '../../../src/test/ios/driver.ts'

const STATUS_BAR = { PORTRAIT: 50, LANDSCAPE: 0 }
const SCREEN = { width: 400, height: 850 }
/** What the keyboard leaves of the page. */
const ABOVE_KEYS = { PORTRAIT: 440, LANDSCAPE: 180 }

export interface FakeDevice {
  driver: Driver
  /** What Safari and the Home Screen do. */
  show: (url: string) => Promise<void>
  page: Page
}

export async function fakeDevice(browser: Browser, home: string): Promise<FakeDevice> {
  let held: Orientation = 'PORTRAIT'
  const sizes = () => (held === 'PORTRAIT' ? SCREEN : { width: SCREEN.height, height: SCREEN.width })
  const viewport = () => ({ width: sizes().width, height: sizes().height - STATUS_BAR[held] })
  const context = await browser.newContext({ viewport: viewport(), isMobile: true, hasTouch: true })
  const page = await context.newPage()
  const session = await context.newCDPSession(page)
  const setAreas = async (): Promise<void> => {
    const insets = held === 'PORTRAIT' ? { bottom: 34 } : { left: 60, right: 60, bottom: 20 }
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets })
  }
  /* As on a phone, the areas come when all else has come to rest. */
  const fit = async (): Promise<void> => {
    await page.setViewportSize(viewport())
    setTimeout(() => void setAreas().catch(() => {}), 600)
  }
  await page.setViewportSize(viewport())
  await setAreas()

  /* The keys follow the focus, as the phone's do. */
  const keys = (): Promise<void> =>
    page.evaluate((above) => {
      const { nuxtStackInspect: api }: { nuxtStackInspect?: { keyboard: (visible: number | null) => void } } =
        globalThis as object
      const update = (): void => {
        const isTyping = document.activeElement?.matches('input,textarea') === true
        document.querySelector('#keys')?.remove()
        if (isTyping) {
          const drawn = document.createElement('div')
          drawn.id = 'keys'
          drawn.style.cssText = `position:fixed;z-index:9;left:0;right:0;bottom:0;top:${String(above)}px;background:#ccc`
          document.documentElement.append(drawn)
        }
        api!.keyboard(isTyping ? above : null)
      }
      Reflect.set(globalThis, 'updateKeys', update)
      for (const name of ['focusin', 'focusout']) document.addEventListener(name, () => setTimeout(update, 60))
    }, ABOVE_KEYS[held])
  page.on('domcontentloaded', () => void keys().catch(() => {}))

  const driver: Driver = {
    ready: async () => true,
    size: async () => sizes(),
    tap: ({ x, y }) => page.touchscreen.tap(x, y - STATUS_BAR[held]),
    hold: (_from, _to, work) => work(),
    async turn(orientation) {
      held = orientation
      await fit()
      await keys()
      await page.evaluate('updateKeys()')
    },
    home: async () => {},
    async openIcon() {
      await page.goto(home)
    },
    sees: async () => true,
    press: async () => true,
    async stop() {
      await page.goto('about:blank')
    },
    async screenshot() {
      /* The bar above the page is of another colour. */
      const shot = await page.screenshot()
      const whole = await browser.newPage({ viewport: sizes() })
      try {
        await whole.setContent(
          `<body style="margin:0;background:#000"><img style="display:block;margin-top:${String(STATUS_BAR[held])}px" src="data:image/png;base64,${shot.toString('base64')}">`,
        )
        return new Uint8Array(await whole.screenshot())
      } finally {
        await whole.close()
      }
    },
  }
  return {
    driver,
    page,
    async show(url) {
      await page.goto(url)
    },
  }
}
