import { createHash } from 'node:crypto'
import { basename } from 'node:path'

/* THE ID OF A BROWSER FILE, by which a store finds its source map. It is made of the file's name, and the name of its content: so the uploader
   (build/upload.ts) and the tunnel (runtime/server/tunnel.ts) come to the same id on their own, the file itself carries nothing, and a tab of an
   older build still names its own files. A file of the same name in the next release is the same file, with the same map. */
export function debugIdOf(file: string): string {
  const hex = createHash('sha256').update(basename(file)).digest('hex')
  /* The shape of a UUID (version 8: made in a way of one's own): stores check it. */
  return [hex.slice(0, 8), hex.slice(8, 12), `8${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join(
    '-',
  )
}
