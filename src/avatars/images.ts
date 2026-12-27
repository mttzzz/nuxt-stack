/* THE TWO COPIES of a picture, by `Bun.Image`: decoded and written anew, so nothing of the received file is kept — no EXIF, no tail. */

import { createHash } from 'node:crypto'

import { createAppError } from '../errors/server.ts'
import { LARGE, SMALL } from './types.ts'

/** A picture from a browser has been cut down in the tab. */
export const UPLOAD_PIXELS = 4096 * 4096
/** A picture the project brings from another system may be a photo straight from a camera. */
export const IMPORT_PIXELS = 50_000_000

export const NOT_A_PICTURE = 'Это не картинка: подойдут JPEG, PNG и WebP'
const BROKEN = 'Картинку не прочитать: файл повреждён или это анимация'

const FORMATS: ReadonlySet<string> = new Set(['jpeg', 'png', 'webp', 'gif'])
/* A picture longer than four of its short sides is drawn smaller: the circle shows only its middle, and a copy must stay small. */
const LONGEST = 4
const END_OF_JPEG = Buffer.from([0xff, 0xd9])
/* A large PNG takes some 200 MB while it is decoded. */
const AT_ONCE = 2

export interface Picture {
  /** Names both copies: the small one is made of the large one. */
  hash: string
  small: Uint8Array
  large: Uint8Array
}

export const unsupported = (message: string) => createAppError({ statusCode: 415, code: 'VALIDATION_ERROR', message })

let busy = 0
const waiting: (() => void)[] = []

async function inTurn<Result>(work: () => Promise<Result>): Promise<Result> {
  if (busy < AT_ONCE) {
    busy += 1
  } else {
    const { promise, resolve } = Promise.withResolvers<void>()
    waiting.push(resolve)
    await promise
  }
  try {
    return await work()
  } finally {
    /* The place goes to the next one as it is. */
    const next = waiting.shift()
    if (next) next()
    else busy -= 1
  }
}

/* Bun draws a JPEG cut in the middle with grey blocks. A whole one has the end mark after the start of its pixels; the preview a camera
   keeps in the EXIF, with a mark of its own, stands before that start. */
function isCutJpeg(bytes: Buffer): boolean {
  let at = 2
  while (at + 4 <= bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda) {
    at += bytes[at + 1] === 0xff ? 1 : 2 + bytes.readUInt16BE(at + 2)
  }
  return !bytes.includes(END_OF_JPEG, at)
}

/* `side` is the short side of the copy; nothing is enlarged. The box is a square by the long side, so the turn a camera noted changes
   nothing in it. */
async function copyOf(bytes: Uint8Array, side: number, maxPixels: number): Promise<Uint8Array> {
  const image = new Bun.Image(bytes, { maxPixels })
  const { width, height } = await image.metadata()
  const long = Math.max(width, height)
  const scale = Math.min(1, side / Math.min(width, height), (LONGEST * side) / long)
  const box = Math.max(1, Math.round(long * scale))
  return image.resize(box, box, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).bytes()
}

function refusalOf(error: unknown, maxPixels: number): unknown {
  const code = error instanceof Error && 'code' in error ? String(error.code) : ''
  if (code === 'ERR_IMAGE_TOO_MANY_PIXELS') {
    const megapixels = String(Math.floor(maxPixels / 1_000_000))
    return unsupported(`Картинка слишком большая: не больше ${megapixels} мегапикселей`)
  }
  if (code === 'ERR_IMAGE_UNKNOWN_FORMAT' || code === 'ERR_IMAGE_FORMAT_UNSUPPORTED') return unsupported(NOT_A_PICTURE)
  return code === 'ERR_IMAGE_DECODE_FAILED' ? unsupported(BROKEN) : error
}

/** The copies of a JPEG, PNG, WebP or GIF, of an animation its first frame where Bun reads one; anything else is a 415 in words. At most
 *  two pictures are worked on at once. */
export function copiesOf(bytes: Uint8Array, maxPixels: number): Promise<Picture> {
  return inTurn(async () => {
    try {
      const { format } = await new Bun.Image(bytes, { maxPixels }).metadata()
      if (!FORMATS.has(format)) throw unsupported(NOT_A_PICTURE)
      if (format === 'jpeg' && isCutJpeg(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))) {
        throw unsupported(BROKEN)
      }
      /* One after another, and the small one from the large one: the picture is decoded in full once. */
      const large = await copyOf(bytes, LARGE, maxPixels)
      const small = await copyOf(large, SMALL, maxPixels)
      return { hash: createHash('sha256').update(large).digest('hex'), small, large }
    } catch (error) {
      throw refusalOf(error, maxPixels)
    }
  })
}
