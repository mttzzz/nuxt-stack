import { createHash } from 'node:crypto'

/** Текст, который brotli не сожмёт легче `kb` килобайт. Один и тот же при каждом вызове. */
export function randomText(name: string, kb: number): string {
  const blocks = Array.from({ length: kb * 32 }, (_, index) =>
    createHash('sha256')
      .update(`${name} ${String(index)}`)
      .digest(),
  )
  return Buffer.concat(blocks).toString('base64')
}
