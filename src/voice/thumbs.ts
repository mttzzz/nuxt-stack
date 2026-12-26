/* WHAT THE FILES OF A DRAFT LOOK AND SOUND LIKE before they are sent: a small copy of a picture for the grid, an address to listen to a
   recording. Photos are decoded one at a time and let go at once: thirty of twelve megapixels held whole would take more memory than a phone
   gives a tab. What the browser cannot draw (HEIC in Chrome) has no copy. */

import { shallowReactive } from 'vue'

/* A cell of the grid at a dense screen. */
const WIDTH = 320
const HEIGHT = 256

/* `null`: the browser cannot draw it. */
const copies = shallowReactive(new Map<File, string | null>())
const asked = new Set<File>()
const sounds = new Map<File, string>()
let queue: Promise<unknown> = Promise.resolve()

/* The middle of the picture, or its top when it is tall, as `object-fit: cover` would cut it. */
async function draw(file: File): Promise<Blob | null> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.max(WIDTH / bitmap.width, HEIGHT / bitmap.height)
    const width = WIDTH / scale
    const canvas = document.createElement('canvas')
    canvas.width = WIDTH
    canvas.height = HEIGHT
    canvas
      .getContext('2d')!
      .drawImage(bitmap, (bitmap.width - width) / 2, 0, width, HEIGHT / scale, 0, 0, WIDTH, HEIGHT)
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.8))
  } finally {
    bitmap.close()
  }
}

async function make(file: File): Promise<void> {
  /* Taken away while it waited. */
  if (!asked.has(file)) return
  const copy = await draw(file).catch(() => null)
  if (asked.has(file)) copies.set(file, copy && URL.createObjectURL(copy))
}

/** Has a small copy made, after those asked before it. */
export function wantCopy(file: File): void {
  if (asked.has(file)) return
  asked.add(file)
  queue = queue.then(() => make(file))
}

/** The address of the small copy: `undefined` while it is being made, `null` for what the browser cannot draw. */
export const copyOf = (file: File): string | null | undefined => copies.get(file)

/** An address to play a recording of the draft by. */
export function soundOf(file: File): string {
  let address = sounds.get(file)
  if (address === undefined) {
    address = URL.createObjectURL(file)
    sounds.set(file, address)
  }
  return address
}

/** The files have left the draft: their addresses are let go. */
export function release(files: readonly { file: File }[]): void {
  for (const { file } of files) {
    for (const address of [copies.get(file), sounds.get(file)]) {
      if (address) URL.revokeObjectURL(address)
    }
    asked.delete(file)
    copies.delete(file)
    sounds.delete(file)
  }
}
