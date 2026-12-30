import type { StackFrame } from '@sentry/core'

/* THE STACK OF AN ERROR, read as the Sentry SDK reads it: an issue is recognized by the names and the places of its frames, so any difference
   here would open a second one for a fault that is already known. */

const MAX_FRAMES = 50
/* The last lines of a stack may be a whole script in `data:`. */
const MAX_LINE = 1024

/* `at url:1:2`; the place may be a bare `undefined`, that is how Chrome on iOS names an injected script. */
const NAMELESS = /^\s*at (?<file>\S+?):(?<line>\d+):(?<column>\d+)\s*$/u
/* `at name (url:1:2)`, `at async url:1:2`, `at name (<anonymous>)`. */
const CHROMIUM =
  /^\s*at (?:(?<name>.+?\)(?: \[.+\])?|.*?) ?\((?![^(]*\) )(?:address at )?)?(?:async )?(?<file>(?:<anonymous>|[-a-z]+:|.*bundle|\/)?.*?)(?::(?<line>\d+))?(?::(?<column>\d+))?\)?\s*$/iu
/* `name@url:1:2`, `url:1:2`, `name@[native code]`: WebKit and Firefox. */
const WEBKIT =
  /^\s*(?<name>.*?)(?:\([^()]*\))?(?:^|@)?(?<file>(?:[-a-z]+)?:\/.*?|\[native code\]|[^@]*(?:bundle|\d+\.js)|\/[\w\-. /=]+)(?::(?<line>\d+))?(?::(?<column>\d+))?\s*$/iu
/* Where the code that called `eval` stands. */
const EVALUATED = /\((?<file>\S*):(?<line>\d+):(?<column>\d+)\)/u
const SAFARI_EXTENSION = /safari-(?:web-)?extension:/u

/* In Chromium the stack begins with the message, and a line of an SQL text may look like a frame too: `at time zone 'UTC'`. The frames are the
   last lines. In WebKit and Firefox there is no message. */
const isFrame = (line: string | undefined): boolean => line?.startsWith('    at ') === true
function frameLines(stack: string): string[] {
  const lines = stack.trimEnd().split('\n')
  if (!isFrame(lines.at(-1))) return lines.filter((line) => !isFrame(line) && !line.includes('Error: '))
  let first = lines.length - 1
  while (isFrame(lines[first - 1])) first -= 1
  return lines.slice(first)
}

/** The place of the failure goes last, as is customary in Sentry. */
export function framesOf(stack: unknown): StackFrame[] {
  const frames: StackFrame[] = []
  if (typeof stack !== 'string') return frames
  for (const text of frameLines(stack)) {
    const line = text.slice(0, MAX_LINE)
    const found = (NAMELESS.exec(line) ?? CHROMIUM.exec(line) ?? WEBKIT.exec(line))?.groups
    if (!found) continue
    const place = (found.file!.startsWith('eval') && EVALUATED.exec(found.file!)?.groups) || found
    const [extension = ''] = SAFARI_EXTENSION.exec(line) ?? []
    let { name = '' } = found
    if (extension !== '') name = name.split('@')[0]!
    frames.unshift({
      filename: place.file!.startsWith(extension) ? place.file! : extension + place.file!,
      function: name && name !== '<anonymous>' ? name : '?',
      in_app: true,
      ...(place.line && { lineno: Number(place.line) }),
      ...(place.column && { colno: Number(place.column) }),
    })
    if (frames.length === MAX_FRAMES) break
  }
  return frames
}
