import { debugImagesOf } from './debug-images.ts'

/* A Sentry envelope: a header line, then «item header, item» pairs. An item takes exactly `length` bytes, and without `length` it runs
   to the line feed. Work on bytes: an attachment can hold anything, and it must pass through unchanged. */

const LF = 0x0a

function lineEnd(bytes: Buffer, from: number): number {
  const end = bytes.indexOf(LF, from)
  return end === -1 ? bytes.length : end
}

function parseObject(bytes: Buffer): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'))
    return typeof value === 'object' && value !== null ? { ...value } : undefined
  } catch {
    return undefined
  }
}

interface Addressee {
  user: Record<string, string>
  /** Of the pod: the tab knows only the one of the build. */
  dsn: string
  /** Its public key. */
  key: string
  /** The directory of the browser files in an address: `/_nuxt/`. */
  assets: string
}

/** The envelope for the store of the pod, with the user and the ids of the source maps in its events. Everything else, including what was not parsed, passes through byte for byte. */
export function addressed(envelope: Buffer, { user, dsn, key, assets }: Addressee): Buffer<ArrayBuffer> {
  const parts: Buffer[] = []
  let copied = 0
  let position = lineEnd(envelope, 0) + 1
  const top = parseObject(envelope.subarray(0, position))
  if (top !== undefined) {
    /* The SDK names the key once more, in the context of the trace. */
    const trace = top.trace ? { trace: { ...Object(top.trace), public_key: key } } : undefined
    parts.push(Buffer.from(JSON.stringify({ ...top, dsn, ...trace })))
    copied = position - 1
  }
  while (position < envelope.length) {
    const headerEnd = lineEnd(envelope, position)
    const header = parseObject(envelope.subarray(position, headerEnd))
    const start = headerEnd + 1
    /* A negative length from someone else's envelope would move parsing backwards, into an infinite loop. */
    const length = typeof header?.length === 'number' && header.length >= 0 ? header.length : undefined
    const end = length === undefined ? lineEnd(envelope, start) : start + length
    const event = header?.type === 'event' ? parseObject(envelope.subarray(start, end)) : undefined
    if (event !== undefined) {
      const images = debugImagesOf(event, assets)
      const known = {
        ...event,
        user: { ...Object(event.user), ...user },
        ...(images && { debug_meta: { ...Object(event.debug_meta), images } }),
      }
      const payload = Buffer.from(JSON.stringify(known))
      const itemHeader = length === undefined ? header : { ...header, length: payload.length }
      parts.push(envelope.subarray(copied, position), Buffer.from(`${JSON.stringify(itemHeader)}\n`), payload)
      copied = end
    }
    position = envelope[end] === LF ? end + 1 : end
  }
  return Buffer.concat([...parts, envelope.subarray(copied)])
}
