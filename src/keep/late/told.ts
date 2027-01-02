/* The word about what a reload has left, and the ways out of it: the same at a form and where the notices stand. */

import { say } from '../../words/keep/index.ts'
import type { KeptWork } from '../types.ts'

export interface Word {
  text: string
  /** Where the form is not beside it: what it is about. */
  title?: string
  /** One line: of a long excerpt its beginning is enough. */
  isLine?: boolean
  ways: { label: string; isBack?: boolean; go: () => void }[]
}

/** It asks, and waits until it is answered. */
export const isQuestion = ({ isOffered, isSent }: KeptWork): boolean => isOffered || isSent

export function wordsOf(work: KeptWork): Word[] {
  const { isOffered, excerpt, isReturned, isSent, hasGaps, missing, files, isOutdated } = work
  const words: Word[] = []
  const answers = [
    { label: say.bringBack, isBack: true, go: () => work.bringBack() },
    { label: say.drop, go: () => work.undo() },
  ]
  if (isSent) {
    const sent = { text: say.sent, ...(excerpt !== '' && !isReturned && { title: say.sentAbout(excerpt) }) }
    /* One question at a time. */
    if (isOffered && !isReturned) return [{ ...sent, ways: answers }]
    /* It stands in the fields again: the warning stays until the form is sent or closed. */
    words.push({ ...sent, ways: isReturned ? [] : [{ label: say.understood, go: () => work.understood() }] })
  }
  if (isOffered) {
    words.push({ isLine: true, text: excerpt === '' ? say.unfinished : say.unfinishedAbout(excerpt), ways: answers })
  }
  const isFilled = isReturned && !isSent
  const rest = [
    isFilled && (!hasGaps || missing.length > 0) && say.returned,
    hasGaps && (missing.length > 0 ? say.missing(missing.join(', ')) : say.partly),
    files.length > 0 && say.files(files.join(', ')),
    isOutdated && say.outdated,
  ].filter((text) => typeof text === 'string')
  if (rest.length === 0) return words
  words.push({
    text: rest.join(' '),
    ways: [
      ...(isOutdated ? [{ label: say.insist, go: () => work.insist() }] : []),
      isFilled ? { label: say.undo, go: () => work.undo() } : { label: say.understood, go: () => work.understood() },
    ],
  })
  return words
}
