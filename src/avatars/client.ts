/* THE PICTURE BEFORE IT LEAVES THE TAB: opened, cut to a square, encoded and sent. Only the window of `/avatars/edit` takes this file: it is
   not in a first screen. */

import { MalformedResponseError, timeoutSignal } from '../errors/index.ts'
import { type AvatarSaved, LARGE, SMALL } from './types.ts'

/* A canvas of Safari holds 16.7 million pixels, and a phone has little memory: a picture is taken down to half of that. */
const WORKING_PIXELS = 4096 * 2048
const WORKING_SIDE = 8192
/* The closest look: the circle holds an eighth of the short side. */
const CLOSEST = 8
const SAVE_MS = 30_000
const QUALITY = 0.9

export interface Point {
  x: number
  y: number
}
interface Size {
  width: number
  height: number
}
/** The square that is cut out, in the pixels of the opened picture: its middle and its side. */
export interface Crop extends Point {
  side: number
}

/** The side of the widest look: the whole short side. */
export const widestSide = ({ width, height }: Size): number => Math.min(width, height)
/** The side of the closest look: not below the small copy, unless the picture itself is. */
export const closestSide = (picture: Size): number =>
  Math.min(widestSide(picture), Math.max(SMALL, widestSide(picture) / CLOSEST))

const between = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high)

/** The square held inside the picture: the circle is never left empty. */
export function held({ x, y, side }: Crop, picture: Size): Crop {
  const kept = between(side, closestSide(picture), widestSide(picture))
  return {
    side: kept,
    x: between(x, kept / 2, picture.width - kept / 2),
    y: between(y, kept / 2, picture.height - kept / 2),
  }
}

export const wholeCrop = (picture: Size): Crop => ({
  x: picture.width / 2,
  y: picture.height / 2,
  side: widestSide(picture),
})

/** A drag, a pinch, a turn of the wheel or a key: points are on the screen, from the middle of the circle. */
export interface Gesture {
  from: Point
  /** Where the point of the picture that was under `from` goes. Without it: stays. */
  to?: Point
  /** Above 1 comes closer. */
  zoom?: number
}

/** The crop after a gesture over a circle `diameter` wide on the screen. */
export function moved(crop: Crop, picture: Size, diameter: number, { from, to = from, zoom = 1 }: Gesture): Crop {
  const side = between(crop.side / zoom, closestSide(picture), widestSide(picture))
  return held(
    {
      side,
      x: crop.x + (from.x * crop.side) / diameter - (to.x * side) / diameter,
      y: crop.y + (from.y * crop.side) / diameter - (to.y * side) / diameter,
    },
    picture,
  )
}

/** The side of what is sent: never enlarged beyond the source. */
export const outputSide = ({ side }: Crop): number => Math.max(1, Math.min(LARGE, Math.round(side)))

/** What is sent and what «Так увидят» shows. `ground` goes under a transparent picture that ends as JPEG. */
export function drawSquare(
  target: HTMLCanvasElement,
  picture: HTMLCanvasElement,
  crop: Crop,
  ground: string | undefined,
): void {
  const side = outputSide(crop)
  if (target.width !== side) target.width = target.height = side
  const context = target.getContext('2d')!
  context.clearRect(0, 0, side, side)
  if (ground) {
    context.fillStyle = ground
    context.fillRect(0, 0, side, side)
  }
  context.imageSmoothingQuality = 'high'
  context.drawImage(picture, crop.x - crop.side / 2, crop.y - crop.side / 2, crop.side, crop.side, 0, 0, side, side)
}

/** The picture as it was shot (the engine turns it by EXIF, once), no larger than a phone holds in a canvas. */
export async function openPicture(file: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    await new Promise((resolve, reject) => {
      image.addEventListener('load', resolve, { once: true })
      image.addEventListener('error', reject, { once: true })
      image.src = url
    })
    /* Off the main thread where the engine can; a picture too large for that is decoded by the drawing. */
    await image.decode().catch(() => {})
    const { naturalWidth: width, naturalHeight: height } = image
    if (width === 0 || height === 0) throw new Error('empty picture')
    const scale = Math.min(1, Math.sqrt(WORKING_PIXELS / (width * height)), WORKING_SIDE / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(width * scale))
    canvas.height = Math.max(1, Math.floor(height * scale))
    /* Safari gives no context once the canvases of the tab take too much memory. */
    const context = canvas.getContext('2d')
    if (!context) throw new Error('no canvas')
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Gives the memory of a canvas back at once, not when the collector comes. */
export function release(canvas: HTMLCanvasElement | undefined): void {
  if (canvas) canvas.width = canvas.height = 0
}

const blobOf = (canvas: HTMLCanvasElement, type: string): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob'))), type, QUALITY)
  })

let webp: Promise<boolean> | undefined
/** Safari's canvas answers with PNG when asked for WebP: the type of the answer decides. */
export function encodesWebp(): Promise<boolean> {
  return (webp ??= blobOf(Object.assign(document.createElement('canvas'), { width: 1, height: 1 }), 'image/webp').then(
    ({ type }) => type === 'image/webp',
  ))
}

export const encodeSquare = (canvas: HTMLCanvasElement, isWebp: boolean): Promise<Blob> =>
  blobOf(canvas, isWebp ? 'image/webp' : 'image/jpeg')

const HEIC = /\.hei[cf]$|^image\/hei[cf]/iu

/** The words about a file the browser did not open. */
export const pictureProblem = ({ name, type }: File): string =>
  HEIC.test(name) || HEIC.test(type)
    ? 'Этот браузер не открывает HEIC. Сохраните фото как JPEG и выберите его.'
    : 'Не получилось открыть фото. Выберите JPEG, PNG или WebP.'

/* Nuxt puts its `$fetch` into `globalThis`; the package has neither its auto-import nor its type. */
type Fetch = <T>(
  url: string,
  options: { method: 'PUT' | 'DELETE'; body?: Blob; retry: 0; signal: AbortSignal },
) => Promise<T>

/** Sends the picture, or takes it away without one. Answers with the address to show; `null`: the initials. */
export async function sendPicture(address: string, picture: Blob | undefined): Promise<string | null> {
  const request = Reflect.get(globalThis, '$fetch') as Fetch
  const answer = await request<AvatarSaved>(address, {
    method: picture ? 'PUT' : 'DELETE',
    ...(picture && { body: picture }),
    retry: 0,
    signal: timeoutSignal(SAVE_MS),
  })
  /* A body cut short parses into a string without an error. */
  if (typeof answer !== 'object') throw new MalformedResponseError('ожидали объект')
  return answer.image
}
