import { debugIdOf } from '../../debug-id.ts'

interface DebugImage {
  type: 'sourcemap'
  code_file: string
  debug_id: string
}

/* The event is anyone's: whatever is not there or is something else gives an empty list. */
const listIn = (holder: unknown, name: string): unknown[] => {
  const list: unknown = Object(holder)[name]
  return Array.isArray(list) ? list : []
}

/* The browser writes a name in its frames as in an address: `%D1%84.js`. */
function decoded(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/**
 * Source maps of the browser files an event names: `debug_meta.images`. `undefined`: it names none of ours, or it brings its own ids, as tabs of
 * builds that marked the files do. A store compares `code_file` with the address in the frame character for character, also when the files are on a
 * CDN. `assets` is the directory of the build in an address, `/_nuxt/`.
 */
export function debugImagesOf(event: Record<string, unknown>, assets: string): DebugImage[] | undefined {
  if (listIn(event.debug_meta, 'images').length > 0) return undefined
  const holders = [event.exception, event.threads].flatMap((holder) => listIn(holder, 'values'))
  const files = holders
    .flatMap((holder) => listIn(Object(holder).stacktrace, 'frames'))
    .map((frame): unknown => Object(frame).abs_path ?? Object(frame).filename)
  const images = [...new Set(files)].flatMap((file): DebugImage[] => {
    if (typeof file !== 'string' || !file.includes(assets)) return []
    const path = file.replace(/[?#].*$/su, '')
    return /\.m?js$/u.test(path) ? [{ type: 'sourcemap', code_file: file, debug_id: debugIdOf(decoded(path)) }] : []
  })
  return images.length > 0 ? images : undefined
}
