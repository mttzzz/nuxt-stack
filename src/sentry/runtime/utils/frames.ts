import type { StackFrame } from '@sentry/core'

import { SECRETS, applyRules } from '../../privacy.ts'
import { clip } from './clip.ts'

/* THE STACK OF AN ERROR, read as the Sentry SDK reads it: an issue is recognized by the names and the places of its frames, so any difference
   here would open a second one for a fault that is already known. */

const MAX_FRAMES = 50
/* The last lines of a stack may be a whole script in `data:`. Its secrets go before it is clipped: no rule would recognize half of one. */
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

/* In Chromium the stack begins with the message, and a line of an SQL text may look like a frame too: `at time zone 'UTC'`. So the frames are
   the first ones after the message; where the stack does not have it (someone has given the error another), the last ones. Whatever someone has
   written below them does not count. In WebKit and Firefox there is no message. */
const isFrame = (line: string): boolean => line.startsWith('    at ')
const isText = (line: string): boolean => !isFrame(line)
function frameLines(stack: string, message: unknown): string[] {
  const at = typeof message === 'string' && message ? stack.indexOf(message) : -1
  if (at !== -1 && /^[^\n@]*: $/u.test(stack.slice(0, at))) {
    const lines = stack.slice(at + String(message).length).split('\n')
    const start = lines.findIndex(isFrame)
    if (start === -1) return []
    const end = lines.findIndex((line, index) => index > start && isText(line))
    return lines.slice(start, end === -1 ? undefined : end)
  }
  const lines = stack.split('\n')
  const end = lines.findLastIndex(isFrame) + 1
  if (end === 0) return lines.filter((line) => !line.includes('Error: '))
  return lines.slice(lines.slice(0, end).findLastIndex(isText) + 1, end)
}

/** The place of the failure goes last, as is customary in Sentry. */
export function framesOf(stack: unknown, message?: unknown): StackFrame[] {
  const frames: StackFrame[] = []
  if (typeof stack !== 'string') return frames
  for (const text of frameLines(stack, message)) {
    const line = text.length > MAX_LINE ? clip(applyRules(text, SECRETS), MAX_LINE) : text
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
