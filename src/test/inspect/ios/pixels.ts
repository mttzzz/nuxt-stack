/* PICTURES OF THE SCREEN read by the browser that is open anyway: nothing else here can take a PNG apart. */
// @ts-ignore: a project without Playwright does not have the module
import type { Browser } from '@playwright/test'

import type { Edges } from '../browser/api.ts'

export interface Pixels {
  /** How far down from `from` the screen is painted with this colour, in points of a screen `width` wide. */
  paintedDownTo: (picture: Uint8Array<ArrayBuffer>, color: string, from: number, width: number) => Promise<number>
  /** A part of the screen with a frame around the culprit, as a PNG. */
  crop: (picture: Uint8Array<ArrayBuffer>, part: Edges, width: number, frame?: Edges) => Promise<Uint8Array>
  close: () => Promise<void>
}

export async function openPixels(browser: Browser): Promise<Pixels> {
  const page = await browser.newPage()
  return {
    paintedDownTo: (picture, color, from, width) =>
      page.evaluate(
        async ([data, wanted, start, points]: [string, string, number, number]) => {
          const image = await createImageBitmap(await (await fetch(data)).blob())
          const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true })!
          canvas.fillStyle = wanted
          canvas.fillRect(0, 0, 1, 1)
          const sought = canvas.getImageData(0, 0, 1, 1).data
          canvas.drawImage(image, 0, 0)
          const ratio = image.width / points
          /* The screen has a wide gamut: a colour comes back a few steps off. The glass of the system tints it far more. */
          const isPainted = (y: number): boolean => {
            const { data: row } = canvas.getImageData(0, y, image.width, 1)
            let count = 0
            for (let at = 0; at < row.length; at += 4)
              if ([0, 1, 2].every((part) => Math.abs(row[at + part]! - sought[part]!) < 40)) count += 1
            return count > image.width * 0.6
          }
          let y = Math.round(start * ratio)
          while (y < image.height && isPainted(y)) y += 1
          return y / ratio
        },
        [`data:image/png;base64,${picture.toBase64()}`, color, from, width] as [string, string, number, number],
      ),
    async crop(picture, part, width, frame) {
      const made = await page.evaluate(
        async ([data, { left, top, right, bottom }, points, box]: [string, Edges, number, Edges | undefined]) => {
          const image = await createImageBitmap(await (await fetch(data)).blob())
          const ratio = image.width / points
          /* A point of the screen is enough for the eye, three are for a printer. */
          const [w, h] = [Math.max(Math.round(right - left), 1), Math.max(Math.round(bottom - top), 1)]
          const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h })
          const context = canvas.getContext('2d')!
          context.drawImage(image, left * ratio, top * ratio, w * ratio, h * ratio, 0, 0, w, h)
          if (box) {
            context.strokeStyle = '#f0f'
            context.lineWidth = 2
            context.strokeRect(
              box.left - left - 1,
              box.top - top - 1,
              box.right - box.left + 2,
              box.bottom - box.top + 2,
            )
          }
          return canvas.toDataURL('image/png')
        },
        [`data:image/png;base64,${picture.toBase64()}`, part, width, frame] as [
          string,
          Edges,
          number,
          Edges | undefined,
        ],
      )
      return Uint8Array.fromBase64(made.slice(made.indexOf(',') + 1))
    },
    close: () => page.close(),
  }
}
