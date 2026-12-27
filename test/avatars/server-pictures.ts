/* Pictures made on the spot, down to the bytes where an encoder cannot make them: no picture file is kept in the repository. */

import { crc32, deflateSync } from 'node:zlib'

export type Rgba = readonly [red: number, green: number, blue: number, alpha: number]

export interface PngOptions {
  width: number
  height: number
  depth?: 8 | 16
  /* The pixel at a place; a flat colour when left out. */
  pixel?: (x: number, y: number) => Rgba
}

const u32 = (value: number): Buffer => {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(value)
  return bytes
}

const pngChunk = (type: string, data: Uint8Array): Buffer => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  return Buffer.concat([u32(data.length), body, u32(crc32(body))])
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const header = (width: number, height: number, depth: number): Buffer =>
  Buffer.concat([u32(width), u32(height), Buffer.from([depth, 6, 0, 0, 0])])

/** RGBA samples, a filter byte before each row. */
function rows({ width, height, depth = 8, pixel = () => [90, 120, 200, 255] }: PngOptions): Buffer {
  const sample = depth / 8
  const stride = 1 + width * 4 * sample
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const colour = pixel(x, y)
      for (let channel = 0; channel < 4; channel += 1) {
        const at = y * stride + 1 + (x * 4 + channel) * sample
        /* A 16-bit sample repeats the byte, so both depths are the same colour. */
        raw.fill(colour[channel]!, at, at + sample)
      }
    }
  }
  return raw
}

export function png(options: PngOptions): Buffer {
  const { width, height, depth = 8 } = options
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header(width, height, depth)),
    pngChunk('IDAT', deflateSync(rows(options))),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/** A PNG of one colour of any size, small in bytes however many pixels: no JavaScript loop over them. */
export function blankPng(width: number, height: number): Buffer {
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header(width, height, 8)),
    pngChunk('IDAT', deflateSync(Buffer.alloc((1 + width * 4) * height), { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/** A PNG of two frames. */
export function animatedPng(): Buffer {
  const size = { width: 16, height: 16 }
  const frame = (sequence: number) =>
    pngChunk('fcTL', Buffer.concat([u32(sequence), u32(16), u32(16), u32(0), u32(0), Buffer.from([0, 1, 0, 10, 0, 0])]))
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header(16, 16, 8)),
    pngChunk('acTL', Buffer.concat([u32(2), u32(0)])),
    frame(0),
    pngChunk('IDAT', deflateSync(rows(size))),
    frame(1),
    pngChunk('fdAT', Buffer.concat([u32(2), deflateSync(rows({ ...size, pixel: () => [200, 40, 40, 255] }))])),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/** A GIF of two one-pixel frames. */
export function animatedGif(): Buffer {
  const frame = [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0]
  return Buffer.concat([
    Buffer.from('GIF89a', 'latin1'),
    Buffer.from([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255, ...frame, ...frame, 0x3b]),
  ])
}

const riffChunk = (type: string, data: Uint8Array): Buffer => {
  const length = Buffer.alloc(4)
  length.writeUInt32LE(data.length)
  return Buffer.concat([Buffer.from(type, 'latin1'), length, data, Buffer.alloc(data.length % 2)])
}

const u24 = (value: number): number[] => [value & 255, (value >> 8) & 255, (value >> 16) & 255]

/** A WebP of two frames. */
export async function animatedWebp(): Promise<Buffer> {
  const still = Buffer.from(await new Bun.Image(png({ width: 16, height: 16 })).webp({ lossless: true }).bytes())
  /* Behind `RIFF`, the length and `WEBP` comes the one chunk of the picture. */
  const picture = still.subarray(12)
  const frame = riffChunk(
    'ANMF',
    Buffer.concat([Buffer.from([...u24(0), ...u24(0), ...u24(15), ...u24(15), ...u24(100), 0]), picture]),
  )
  const body = Buffer.concat([
    Buffer.from('WEBP', 'latin1'),
    riffChunk('VP8X', Buffer.from([0x02, 0, 0, 0, ...u24(15), ...u24(15)])),
    riffChunk('ANIM', Buffer.alloc(6)),
    frame,
    frame,
  ])
  return riffChunk('RIFF', body)
}

/** A JPEG of one colour with 1, 3 or 4 channels, four being the inks of print: a baseline stream written by hand, as Bun encodes colour of
 *  three channels only. */
export function flatJpeg(width: number, height: number, channels: readonly number[]): Buffer {
  const segment = (marker: number, data: readonly number[]) => [
    0xff,
    marker,
    (data.length + 2) >> 8,
    (data.length + 2) & 255,
    ...data,
  ]
  /* One block of 8×8 per channel in every place. Twelve codes of four bits for the size of the first coefficient, one code of one bit for
     «the rest are zero»; a quantiser of 8 makes the coefficient the colour itself, counted from 128. */
  let bits = ''
  const blocks = Math.ceil(width / 8) * Math.ceil(height / 8)
  const before = channels.map(() => 0)
  for (let block = 0; block < blocks; block += 1) {
    for (let channel = 0; channel < channels.length; channel += 1) {
      const value = channels[channel]! - 128
      const difference = value - before[channel]!
      before[channel] = value
      const size = difference === 0 ? 0 : Math.abs(difference).toString(2).length
      bits += size.toString(2).padStart(4, '0')
      if (size > 0) bits += (difference > 0 ? difference : difference + (1 << size) - 1).toString(2).padStart(size, '0')
      bits += '0'
    }
  }
  bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, '1')
  const data: number[] = []
  for (let at = 0; at < bits.length; at += 8) {
    const byte = Number.parseInt(bits.slice(at, at + 8), 2)
    data.push(byte, ...(byte === 0xff ? [0] : []))
  }
  const ids = channels.map((_, index) => index + 1)
  return Buffer.from([
    0xff,
    0xd8,
    /* The marker by which four channels are read as inks, not as anything else. */
    ...(ids.length === 4 ? segment(0xee, [...Buffer.from('Adobe', 'latin1'), 0, 100, 0, 0, 0, 0, 0]) : []),
    ...segment(0xdb, [0, ...Array<number>(64).fill(8)]),
    ...segment(0xc0, [
      8,
      height >> 8,
      height & 255,
      width >> 8,
      width & 255,
      ids.length,
      ...ids.flatMap((id) => [id, 0x11, 0]),
    ]),
    ...segment(0xc4, [
      0x00,
      0,
      0,
      0,
      12,
      ...Array<number>(12).fill(0),
      ...Array.from({ length: 12 }, (_, size) => size),
    ]),
    ...segment(0xc4, [0x10, 1, ...Array<number>(15).fill(0), 0]),
    ...segment(0xda, [ids.length, ...ids.flatMap((id) => [id, 0]), 0, 63, 0]),
    ...data,
    0xff,
    0xd9,
  ])
}

/** A JPEG with noise, so that it does not compress away: what a photo weighs. */
export async function photoJpeg(width: number, height: number, quality = 90): Promise<Buffer> {
  let seed = width * 31 + height
  const noise = (): number => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed % 40
  }
  const source = png({
    width,
    height,
    pixel: (x, y) => [((x * 200) / width + noise()) | 0, ((y * 200) / height + noise()) | 0, noise() * 5, 255],
  })
  return Buffer.from(await new Bun.Image(source).jpeg({ quality }).bytes())
}

/** A JPEG with an EXIF block as a phone writes it: the turn of the camera and a text that must not survive. */
export function withExif(jpeg: Uint8Array, orientation: number, secret: string): Buffer {
  const text = Buffer.from(`${secret}\0`, 'latin1')
  const tiff = Buffer.alloc(8 + 2 + 2 * 12 + 4)
  tiff.write('MM', 0, 'latin1')
  tiff.writeUInt16BE(42, 2)
  tiff.writeUInt32BE(8, 4)
  tiff.writeUInt16BE(2, 8)
  /* ImageDescription: text, kept after the directory. */
  tiff.writeUInt16BE(0x010e, 10)
  tiff.writeUInt16BE(2, 12)
  tiff.writeUInt32BE(text.length, 14)
  tiff.writeUInt32BE(tiff.length, 18)
  /* Orientation. */
  tiff.writeUInt16BE(0x0112, 22)
  tiff.writeUInt16BE(3, 24)
  tiff.writeUInt32BE(1, 26)
  tiff.writeUInt16BE(orientation, 30)
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, text])
  const length = payload.length + 2
  return Buffer.concat([
    jpeg.subarray(0, 2),
    Buffer.from([0xff, 0xe1, length >> 8, length & 255]),
    payload,
    jpeg.subarray(2),
  ])
}
