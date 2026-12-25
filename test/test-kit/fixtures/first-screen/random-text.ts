import { createHash } from 'node:crypto'

/** Text that brotli cannot compress to less than `kb` kilobytes. The same on every call. */
export function randomText(name: string, kb: number): string {
  const blocks = Array.from({ length: kb * 32 }, (_, index) =>
    createHash('sha256')
      .update(`${name} ${String(index)}`)
      .digest(),
  )
  return Buffer.concat(blocks).toString('base64')
}
