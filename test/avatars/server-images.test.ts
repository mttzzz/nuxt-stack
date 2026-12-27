import { describe, expect, test } from 'bun:test'
import { inflateSync } from 'node:zlib'

import { copiesOf, IMPORT_PIXELS, NOT_A_PICTURE, UPLOAD_PIXELS } from '../../src/avatars/images.ts'
import {
  animatedGif,
  animatedPng,
  animatedWebp,
  blankPng,
  flatJpeg,
  photoJpeg,
  png,
  withExif,
} from './server-pictures.ts'

/* The two copies, by the real `Bun.Image`, of pictures made on the spot. */

const sizeOf = async (bytes: Uint8Array): Promise<string> => {
  const { width, height, format } = await new Bun.Image(bytes).metadata()
  return `${format} ${String(width)}x${String(height)}`
}

const sizes = async (bytes: Uint8Array): Promise<string[]> => {
  const { large, small } = await copiesOf(bytes, IMPORT_PIXELS)
  return [await sizeOf(large), await sizeOf(small)]
}

/** The first pixel, as a PNG of the copy holds it: no filter of a PNG changes the first one. */
async function cornerOf(bytes: Uint8Array): Promise<number[]> {
  const file = Buffer.from(await new Bun.Image(bytes).png().bytes())
  const data: Buffer[] = []
  for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at)) {
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT')
      data.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)))
  }
  return [...inflateSync(Buffer.concat(data)).subarray(1, 5)]
}

const refused = (bytes: Uint8Array, message: string, maxPixels = IMPORT_PIXELS) =>
  expect(copiesOf(bytes, maxPixels)).rejects.toMatchObject({ status: 415, message })

const BROKEN = 'Картинку не прочитать: файл повреждён или это анимация'

describe('sizes', () => {
  test('the short side is 512 and 96, and nothing is enlarged', async () => {
    expect(await sizes(png({ width: 1200, height: 900 }))).toEqual(['webp 683x512', 'webp 128x96'])
    expect(await sizes(png({ width: 200, height: 300 }))).toEqual(['webp 200x300', 'webp 96x144'])
    expect(await sizes(png({ width: 40, height: 40 }))).toEqual(['webp 40x40', 'webp 40x40'])
    expect(await sizes(png({ width: 1, height: 1 }))).toEqual(['webp 1x1', 'webp 1x1'])
  })

  test('a small picture, as other systems keep them, is taken and never enlarged', async () => {
    expect(await sizes(await photoJpeg(50, 50))).toEqual(['webp 50x50', 'webp 50x50'])
    expect(await sizes(await photoJpeg(64, 48))).toEqual(['webp 64x48', 'webp 64x48'])
    expect(await sizes(png({ width: 80, height: 100 }))).toEqual(['webp 80x100', 'webp 80x100'])
    expect(await sizes(await photoJpeg(100, 100))).toEqual(['webp 100x100', 'webp 96x96'])
  })

  test('a very long picture is held to four of its short sides', async () => {
    expect(await sizes(blankPng(10_000, 100))).toEqual(['webp 2048x20', 'webp 384x4'])
    expect(await sizes(blankPng(1, 20_000))).toEqual(['webp 1x2048', 'webp 1x384'])
  })
})

describe('what is kept of the file', () => {
  test('the turn of the camera is applied, and nothing of the EXIF is left', async () => {
    const photo = withExif(await photoJpeg(600, 900), 6, 'PLACE-OF-THE-SHOT')

    const { large, small } = await copiesOf(photo, UPLOAD_PIXELS)

    expect([await sizeOf(large), await sizeOf(small)]).toEqual(['webp 768x512', 'webp 144x96'])
    for (const copy of [large, small]) {
      expect(Buffer.from(copy).includes('Exif')).toBe(false)
      expect(Buffer.from(copy).includes('PLACE-OF-THE-SHOT')).toBe(false)
    }
  })

  test('transparency stays: what is under it is the circle’s own background', async () => {
    const half = png({ width: 120, height: 120, pixel: () => [200, 40, 40, 128] })
    const { large, small } = await copiesOf(half, UPLOAD_PIXELS)

    expect([(await cornerOf(large))[3], (await cornerOf(small))[3]]).toEqual([128, 128])
  })

  test('the inks of print and 16 bits come out as ordinary colour', async () => {
    const cyan = await copiesOf(flatJpeg(32, 32, [0, 255, 255, 255]), UPLOAD_PIXELS)
    const deep = await copiesOf(png({ width: 32, height: 32, depth: 16 }), UPLOAD_PIXELS)

    const [red, green, blue] = await cornerOf(cyan.large)
    expect([red! < 30, green! > 225, blue! > 225]).toEqual([true, true, true])
    for (const [channel, wanted] of (await cornerOf(deep.large)).slice(0, 3).entries()) {
      expect(Math.abs(wanted - [90, 120, 200][channel]!)).toBeLessThan(8)
    }
  })

  test('the same picture has the same name, another one another', async () => {
    const one = png({ width: 64, height: 64 })
    const other = png({ width: 64, height: 64, pixel: () => [1, 2, 3, 255] })
    const [first, again, second] = await Promise.all([one, one, other].map((file) => copiesOf(file, UPLOAD_PIXELS)))

    expect(first!.hash).toMatch(/^[\da-f]{64}$/u)
    expect([again!.hash === first!.hash, second!.hash === first!.hash]).toEqual([true, false])
  })
})

describe('what is refused', () => {
  test('what is not a picture', async () => {
    /* One pixel of a bitmap: Bun reads it, a portal does not take it. */
    const bitmap = Buffer.from(
      `424d3a0000000000000036000000280000000100000001000000010018000000000004000000130b0000130b000000000000000000000000ff00`,
      'hex',
    )
    await refused(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), NOT_A_PICTURE)
    await refused(Buffer.from('just text'), NOT_A_PICTURE)
    await refused(new Uint8Array(0), NOT_A_PICTURE)
    await refused(bitmap, NOT_A_PICTURE)
  })

  test('a picture cut in the middle, also a JPEG whose preview has an end mark of its own', async () => {
    const jpeg = await photoJpeg(300, 300)
    const transparent = png({ width: 80, height: 80, pixel: (x, y) => [x * 3, y * 3, 0, 128] })
    const webp = await new Bun.Image(jpeg).webp().bytes()

    await refused(jpeg.subarray(0, jpeg.length / 2), BROKEN)
    await refused(jpeg.subarray(0, -2), BROKEN)
    await refused(withExif(jpeg, 1, '\u00ff\u00d9').subarray(0, jpeg.length / 2), BROKEN)
    await refused(transparent.subarray(0, -40), BROKEN)
    await refused(webp.subarray(0, webp.length / 2), BROKEN)
    /* A phone writes more after the end mark: that file is whole. */
    expect(await sizes(Buffer.concat([jpeg, Buffer.from('a video of the moment')]))).toEqual([
      'webp 300x300',
      'webp 96x96',
    ])
  })

  test('more pixels than allowed, by the header alone', async () => {
    const huge = blankPng(4097, 4097)

    await refused(huge, 'Картинка слишком большая: не больше 16 мегапикселей', UPLOAD_PIXELS)
    await refused(blankPng(8000, 6300), 'Картинка слишком большая: не больше 50 мегапикселей')
    expect(await sizes(huge)).toEqual(['webp 512x512', 'webp 96x96'])
  })

  test('an animation gives its first frame where Bun reads one, and is refused where it does not', async () => {
    expect(await sizes(animatedGif())).toEqual(['webp 1x1', 'webp 1x1'])
    const { large } = await copiesOf(animatedPng(), UPLOAD_PIXELS)
    expect((await cornerOf(large)).slice(2, 3)[0]).toBeGreaterThan(180)
    await refused(await animatedWebp(), BROKEN)
  })
})
