/* A FINGER ON THE DEVICE: taps, turns and pictures by WebDriverAgent. Coordinates are points of the screen as it is held. */
import { setTimeout as delay } from 'node:timers/promises'

export type Orientation = 'PORTRAIT' | 'LANDSCAPE'

export interface Point {
  x: number
  y: number
}

export interface Driver {
  /** Waits for WebDriverAgent to answer; `false`: it has not. */
  ready: (seconds: number) => Promise<boolean>
  /** The size of the screen as it is held. */
  size: () => Promise<{ width: number; height: number }>
  tap: (at: Point) => Promise<void>
  /** A finger that moves from one point to another and rests there while `work` runs. */
  hold: <T>(from: Point, to: Point, work: () => Promise<T>) => Promise<T>
  turn: (orientation: Orientation) => Promise<void>
  home: () => Promise<void>
  /** Opens the app with this name from the Home Screen. */
  openIcon: (name: string) => Promise<void>
  /** What the system shows, by a predicate of XCUITest. */
  sees: (predicate: string) => Promise<boolean>
  /** Presses what the system shows, by a predicate of XCUITest; `false`: it is not there within this time. */
  press: (predicate: string, seconds?: number) => Promise<boolean>
  stop: (bundle: string) => Promise<void>
  /** The whole screen, a PNG. */
  screenshot: () => Promise<Uint8Array<ArrayBuffer>>
}

const ANSWER_MS = 40_000
/** How long the finger of `hold` rests: the page is asked in that time. */
const REST_MS = 1_200
const MOVE_MS = 350
const MOST_PAGES = 5
const ADD = `label CONTAINS[c] 'Add to Home Screen'`
const MORE = `label CONTAINS[c] 'View More'`
const AS_APP = `label CONTAINS[c] 'Open as Web App'`
const CONFIRM = `name == 'AddToHomeScreenAddButton' OR (label == 'Add' AND type == 'XCUIElementTypeButton')`

export function driverAt(port: number): Driver {
  let session = ''
  async function ask<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const response = await fetch(`http://127.0.0.1:${String(port)}${path}`, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body) }),
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(ANSWER_MS),
    })
    const { value }: { value: T & { error?: string; message?: string } } = JSON.parse(await response.text())
    if (response.ok) return value
    throw new Error(`WebDriverAgent ${path}: ${value.error ?? response.status} ${value.message?.slice(0, 200) ?? ''}`)
  }
  const act = <T>(path: string, body: unknown = {}): Promise<T> => ask<T>('POST', `${session}${path}`, body)
  const find = async (predicate: string): Promise<string[]> => {
    const found = await act<Record<string, string>[]>('/elements', { using: 'predicate string', value: predicate })
    return found.map((element) => Object.values(element)[0]!)
  }
  const size = (): Promise<{ width: number; height: number }> => ask('GET', `${session}/window/size`)

  return {
    size,
    async ready(seconds) {
      const deadline = Date.now() + seconds * 1_000
      while (session === '') {
        try {
          const { sessionId } = await ask<{ sessionId: string }>('POST', '/session', {
            /* Whatever else the system asks over the page. */
            capabilities: { alwaysMatch: { defaultAlertAction: 'dismiss' } },
          })
          session = `/session/${sessionId}`
        } catch (error) {
          if (Date.now() > deadline) return false
          if (!(error instanceof Error)) throw error
          await delay(500)
        }
      }
      /* It would wait for a page to stand still before every press, and a page with a spinner never does. */
      await act('/appium/settings', { settings: { waitForIdleTimeout: 0, animationCoolOffTimeout: 0 } })
      return true
    },
    tap: ({ x, y }) => act('/wda/tap', { x: Math.round(x), y: Math.round(y) }),
    async hold(from, to, work) {
      const gesture = act('/actions', {
        actions: [
          {
            type: 'pointer',
            id: 'finger',
            parameters: { pointerType: 'touch' },
            actions: [
              { type: 'pointerMove', duration: 0, x: Math.round(from.x), y: Math.round(from.y) },
              { type: 'pointerDown', button: 0 },
              { type: 'pause', duration: 60 },
              { type: 'pointerMove', duration: MOVE_MS, x: Math.round(to.x), y: Math.round(to.y) },
              { type: 'pause', duration: REST_MS },
              { type: 'pointerUp', button: 0 },
            ],
          },
        ],
      })
      try {
        return await work()
      } finally {
        await gesture
      }
    },
    async turn(orientation) {
      /* An app that is still opening does not turn, and that is an error here. */
      for (let attemptsLeft = 6; ; attemptsLeft -= 1) {
        try {
          return await act('/orientation', { orientation })
        } catch (error) {
          if (attemptsLeft === 0) throw error
          await delay(500)
        }
      }
    },
    async home() {
      await ask('POST', '/wda/homescreen', {})
      /* Icons have their boxes when the screen has come to rest. */
      await delay(1_000)
    },
    async openIcon(name) {
      /* An icon on a page of the Home Screen that is not shown has no box, and a press on it does nothing: the pages are turned, first on
         and then back, for the one shown may be any of them. */
      const { width, height } = await size()
      const [y, right, left] = [height * 0.5, width * 0.88, width * 0.12]
      for (let page = 0; page < 3 * MOST_PAGES; page += 1) {
        const icons = await find(`type == 'XCUIElementTypeIcon' AND name == '${name.replaceAll("'", String.raw`\'`)}'`)
        for (const icon of icons.toReversed()) {
          const box = await ask<{ width: number }>('GET', `${session}/element/${icon}/rect`)
          if (box.width === 0) continue
          await act(`/element/${icon}/click`)
          return
        }
        const [fromX, toX] = page < MOST_PAGES ? [right, left] : [left, right]
        await act('/wda/dragfromtoforduration', { fromX, fromY: y, toX, toY: y, duration: 0.05 })
        await delay(700)
      }
      throw new Error(`на экране «Домой» нет значка ${name}`)
    },
    sees: async (predicate) => (await find(predicate)).length > 0,
    async press(predicate, seconds = 5) {
      const deadline = Date.now() + seconds * 1_000
      for (;;) {
        const [first] = await find(predicate)
        /* What still slides in may be gone from its place by the press. */
        const isPressed =
          first !== undefined &&
          (await act(`/element/${first}/click`).then(
            () => true,
            () => false,
          ))
        if (isPressed || Date.now() > deadline) return isPressed
        await delay(300)
      }
    },
    stop: (bundleId) => act('/wda/apps/terminate', { bundleId }),
    screenshot: async () => Uint8Array.fromBase64(await ask<string>('GET', '/screenshot')),
  }
}

/**
 * Adds the page that is open in Safari to the Home Screen, as a person does: iOS reads the manifest of the site only then. `find` looks for
 * the name of the new app.
 */
export async function addToHomeScreen(
  { press, sees }: Driver,
  isPhone: boolean,
  find: () => Promise<string | undefined>,
): Promise<string> {
  /* The buttons of Safari answer to their names in any language; the rows of the system's sheet do not. */
  if (isPhone) await press(`name == 'MoreMenuButton'`)
  /* A press on what is still sliding in lands on its neighbour. */
  await delay(1_200)
  await press(`name == 'ShareButton'`)
  await delay(1_200)
  /* The sheet unfolds, and there a press may be taken and do nothing: what counts is what has come of it. */
  for (let attemptsLeft = 15; attemptsLeft > 0; attemptsLeft -= 1) {
    await delay(700)
    /* Until iOS has read the manifest there is no word of an app, and what is added is a bookmark. */
    if (attemptsLeft > 5 && (await sees(CONFIRM)) && !(await sees(AS_APP))) continue
    const isLast = await press(CONFIRM, 0)
    if (!isLast && !(await press(ADD, 0))) await press(MORE, 0)
    const name = isLast ? await find() : undefined
    if (name !== undefined) return name
  }
  throw new Error('Safari не добавил страницу на экран «Домой»')
}
