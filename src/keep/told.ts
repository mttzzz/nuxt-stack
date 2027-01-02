/* The word about what a reload has left, and the ways out of it: the same at a form and where the notices stand. */

import { say } from '../words/keep/index.ts'
import type { KeptWork } from './types.ts'

export interface Word {
  text: string
  /** One line: of a long excerpt its beginning is enough. */
  isLine?: boolean
  ways: { label: string; go: () => void }[]
}

export function wordsOf(work: KeptWork): Word[] {
  const { isOffered, excerpt, isReturned, isSent, hasGaps, files, isOutdated } = work
  const words: Word[] = []
  if (isSent) words.push({ text: say.sent, ways: [{ label: say.understood, go: () => work.understood() }] })
  if (isOffered) {
    words.push({
      isLine: true,
      text: excerpt === '' ? say.unfinished : say.unfinishedAbout(excerpt),
      ways: [
        { label: say.bringBack, go: () => work.bringBack() },
        { label: say.drop, go: () => work.undo() },
      ],
    })
    /* The rest is said once it is back. */
    return words
  }
  const rest = [
    isReturned && !hasGaps && say.returned,
    hasGaps && say.partly,
    files.length > 0 && say.files(files.join(', ')),
    isOutdated && say.outdated,
  ].filter((text) => typeof text === 'string')
  if (rest.length === 0) return words
  words.push({
    text: rest.join(' '),
    ways: [
      ...(isOutdated ? [{ label: say.insist, go: () => work.insist() }] : []),
      isReturned ? { label: say.undo, go: () => work.undo() } : { label: say.understood, go: () => work.understood() },
    ],
  })
  return words
}
