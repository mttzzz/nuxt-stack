/* WHETHER A FORM HAS BEEN SENT. A project sends it in its own way: by `submit`, by a button in the footer of the window, by `submit()` through a
   ref. So what counts is a write that starts right after somebody has asked for it. Money hangs on it: what was sent is not offered again. */

import { hearers } from '../version/state.ts'

/* From a press to its write: a check of the fields lies between them. */
const ASKED_MS = 1500
/* The next step of the same operation goes out right after the answer to the one before. */
const NEXT_MS = 500
/* The gateway has answered instead of the server. */
const NO_ANSWER = new Set([502, 504])

let askedAt = Number.NEGATIVE_INFINITY
let isListening = false

/** Somebody has asked to send: a `submit()` of the project itself. */
export function ask(): void {
  askedAt = performance.now()
}

/** The form was refused by the check of its fields: another write that starts now is not its own. */
export function unask(): void {
  askedAt = Number.NEGATIVE_INFINITY
}

export const isAsked = (within = ASKED_MS): boolean => performance.now() - askedAt < within

/* What only opens, chooses or moves. */
const NO_SEND =
  '[role="tab"], [role="combobox"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [aria-haspopup], [aria-expanded]'

export function heedPresses(): void {
  if (isListening) return
  isListening = true
  const options = { capture: true, passive: true }
  document.addEventListener('submit', ask, options)
  document.addEventListener(
    'click',
    ({ target, isTrusted }) => {
      const button = isTrusted && target instanceof Element ? target.closest('button, a, [role="button"]') : null
      if (button && !button.matches(NO_SEND) && button.closest('[data-kept-word]') === null) ask()
    },
    options,
  )
  document.addEventListener(
    'keydown',
    ({ key, isTrusted, ctrlKey, metaKey }) => {
      if (isTrusted && (key === 'Enter' || ((ctrlKey || metaKey) && key.toLowerCase() === 's'))) ask()
    },
    options,
  )
}

/** `unknown`: no answer has come, and none will. */
type Outcome = 'saved' | 'refused' | 'unknown'

interface Sending {
  /** A write may be that of this form now. */
  isOwn: () => boolean
  onStart: () => void
  onEnd: (outcome: Outcome) => void
}

async function outcomeOf(answer: Promise<unknown>): Promise<Outcome> {
  try {
    const result = await answer
    if (!(result instanceof Response) || result.ok) return 'saved'
    return NO_ANSWER.has(result.status) ? 'unknown' : 'refused'
  } catch {
    return 'unknown'
  }
}

/** Follows the writes of a form while it is open; returns how to stop. */
export function followSending({ isOwn, onStart, onEnd }: Sending): () => void {
  let pending = 0
  let endedAt = Number.NEGATIVE_INFINITY
  let worst: Outcome = 'saved'

  function end(outcome: Outcome): void {
    pending -= 1
    endedAt = performance.now()
    /* Of several steps one without an answer leaves all in doubt. */
    if (outcome === 'unknown' || (outcome === 'refused' && worst === 'saved')) worst = outcome
    if (pending === 0) onEnd(worst)
  }
  const hear = (answer: Promise<unknown>): void => {
    const isNext = pending > 0 || performance.now() - endedAt < NEXT_MS
    if (!isNext && !isOwn()) return
    if (!isNext) worst = 'saved'
    pending += 1
    onStart()
    void outcomeOf(answer).then(end)
  }
  hearers.add(hear)
  return () => hearers.delete(hear)
}
