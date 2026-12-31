/* A PICTURE BESIDE A FINDING: the screen around its element, so that it can be judged without reproducing it. One per cause. */
import { join } from 'node:path'

// @ts-ignore: a project without Playwright does not have the module
import type { Page } from '@playwright/test'

import type { Edges, Finding } from './browser/api.ts'
import { keyOf, type Known, reasonFor } from './findings.ts'
import { pageOf } from './keys.ts'
import { call } from './page.ts'

const MARGIN = 40
const LEAST = { width: 320, height: 160 }
/** A picture that takes longer is given up: the finding is told without it. */
const SHOT_MS = 2_000

/** A crop of the window around `box`, no smaller than `LEAST` and inside the window. */
function around(box: Edges, view: { width: number; height: number }) {
  const side = (from: number, to: number, least: number, size: number): [start: number, length: number] => {
    const length = Math.min(size, Math.max(Math.ceil(to - from) + 2 * MARGIN, least))
    return [Math.max(0, Math.min(Math.round((from + to - length) / 2), size - length)), length]
  }
  const [x, width] = side(box.left, box.right, LEAST.width, view.width)
  const [y, height] = side(box.top, box.bottom, LEAST.height, view.height)
  return { x, y, width, height }
}

async function shoot(page: Page, spot: number, file: string): Promise<boolean> {
  const view = page.viewportSize()
  const box = await call(page, 'frame', spot)
  if (box === undefined || view === null) return false
  try {
    await page.screenshot({ path: file, clip: around(box, view), timeout: SHOT_MS })
    return true
  } finally {
    await call(page, 'unframe')
  }
}

/** Whoever can show the page: a browser or a device. */
export interface Camera {
  /** The route of the page, as the router has it. */
  route: () => Promise<string>
  /** `false`: the element is not there. */
  shoot: (spot: number, file: string) => Promise<boolean>
}

/** Takes the pictures of the findings on the page and names them in the findings. */
export type Photograph = (page: Page, findings: Finding[]) => Promise<void>

const cameraOf = (page: Page): Camera => ({
  route: () => call(page, 'route'),
  shoot: (spot, file) => shoot(page, spot, file),
})

/** Pictures go into `directory`, a path from the project root. A known finding has been judged already and gets none. */
export function photographer(directory: string, known: Known): Photograph {
  const take = album(directory, known)
  return (page, findings) => take(cameraOf(page), findings)
}

/** The same for any camera. */
export function album(directory: string, known: Known): (camera: Camera, findings: Finding[]) => Promise<void> {
  /* By cause: a hundred rows with one defect are one picture. */
  const taken = new Map<string, Promise<string | undefined>>()
  return async (camera, findings) => {
    const shown = findings.filter(({ spot }) => spot !== undefined)
    if (shown.length === 0) return
    const route = pageOf(await camera.route())
    for (const finding of shown) {
      if (reasonFor(finding, route, known) !== undefined) continue
      const cause = keyOf(finding, route)
      const file = join(directory, `${Bun.hash(cause).toString(36)}.png`)
      const picture =
        taken.get(cause) ??
        camera
          .shoot(finding.spot!, file)
          .then((isTaken) => (isTaken ? file : undefined))
          .catch(() => undefined)
      taken.set(cause, picture)
      const path = await picture
      /* The element may be gone by now: a later place of the same cause can still show it. */
      if (path === undefined) taken.delete(cause)
      else finding.picture = path
    }
  }
}
