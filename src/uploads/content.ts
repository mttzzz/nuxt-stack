import { Buffer } from 'node:buffer'

import { type Storage, StorageError } from '../storage/index.ts'
import { withRetry } from '../storage/retry.ts'
import type { FileFormat } from './rules.ts'

/* THE REAL FORMAT is in the first bytes: the ticket's type is what the browser said, and the signature pins those words, not the content. */

const START_BYTES = 4096
const TIMEOUT_MS = 10_000

/* One byte is one character (latin1). HEIC, AVIF, MP4 and MOV share a start, `ftyp`, and differ by four-letter brands: major and compatible. */
const SIGNATURES: Readonly<Record<FileFormat, RegExp>> = {
  JPG: /^\u00FF\u00D8\u00FF/u,
  PNG: /^\u0089PNG\r\n/u,
  WebP: /^RIFF.{4}WEBP/su,
  GIF: /^GIF8[79]a/u,
  AVIF: /^.{4}ftyp(?:.{4}){0,16}avi[fs]/su,
  HEIC: /^.{4}ftyp(?:.{4}){0,16}(?:hei[cmsx]|hev[cx])/su,
  MP4: /^.{4}ftyp(?!avi[fs]|hei|hev|mif1|msf1|qt )/su,
  /* Videos older than `ftyp` start with their content right away. */
  MOV: /^.{4}(?:ftypqt {2}|free|mdat|moov|pnot|skip|wide)/su,
  WebM: /^.E\u00DF\u00A3.{0,60}webm/su,
  /* A PDF may have junk before its header; viewers look for the header in the first kilobyte. */
  PDF: /^.{0,1023}%PDF-/su,
}

/** Which of the formats the start of a file matches. */
export function formatOf(start: Buffer, formats: readonly FileFormat[]): FileFormat | undefined {
  const text = start.toString('latin1')
  return formats.find((format) => SIGNATURES[format].test(text))
}

/** The start of an object and its full size in one request; `null` — there is no object. */
export function readStart(storage: Storage, key: string): Promise<{ start: Buffer; size: number } | null> {
  return withRetry(async () => {
    const response = await fetch(storage.presignRead(key), {
      headers: { range: `bytes=0-${String(START_BYTES - 1)}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (response.status === 404) return null
    if (!response.ok) throw new StorageError(response.status, await response.text(), 'GetObject')
    /* `Content-Range: bytes 0-4095/123456`. */
    const size = Number(response.headers.get('content-range')?.split('/')[1])
    return { start: Buffer.from(await response.arrayBuffer()), size }
  })
}
