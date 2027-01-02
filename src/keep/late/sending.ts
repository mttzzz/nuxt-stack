/* WHETHER A FORM HAS BEEN SENT. A project sends it in its own way: by `submit`, by a button in the footer of the window, by `submit()` through a
   ref. So a press counts that belongs to the form, and the writes that come after it, however late, until the person types again or presses
   something elsewhere. Money hangs on it: what was sent is never offered as unfinished. */

import { isObject } from '../../forms/values.ts'
import { hearers } from '../../version/state.ts'
import { belongsTo, formAround } from './belonging.ts'

/* The next step of the same operation goes out right after the answer to the one before. */
const NEXT_MS = 500

/** `unknown`: no answer has come, or one that does not say whether it was written. */
export type Outcome = 'saved' | 'refused' | 'unknown'

/** A form that may be sent. */
export interface Sender {
  form: () => HTMLElement | undefined
  /** Something of its own was pressed: it may be on its way. */
  onPress: () => void
  /** The person types in it again. */
  onType: () => void
  /** Something was pressed or typed elsewhere: the writes that come are not its own. */
  onElsewhere: () => void
  /** A write that starts now is its own. */
  isOwn: () => boolean
  /** `isNext`: one more step of the same. */
  onStart: (isNext: boolean) => void
  onEnd: (outcome: Outcome) => void
}

interface Heard {
  pending: number
  endedAt: number
  worst: Outcome
}
const senders = new Map<Sender, Heard>()
let askedAt = Number.NEGATIVE_INFINITY
let isListening = false

export const isAsked = (within: number): boolean => performance.now() - askedAt < within

const DIALOG = '[role="dialog"], [role="alertdialog"]'

/* The forms a button belongs to: the one around it, or those nearest to it. `undefined`: any, as with «Да» of a question over the form. */
function formsOf(target: Element): Element[] | undefined {
  const own = target instanceof HTMLButtonElement && target.form ? target.form : formAround(target)
  if (own) return [own]
  for (let at = target.parentElement; at; at = at.parentElement) {
    const forms = at.querySelectorAll('form')
    if (forms.length > 0) return [...forms]
    if (at.matches(DIALOG)) return undefined
  }
  return undefined
}

function press(forms: readonly Element[] | undefined): void {
  askedAt = performance.now()
  for (const sender of senders.keys()) {
    const form = sender.form()
    if (!forms || !form || forms.includes(form)) sender.onPress()
    else sender.onElsewhere()
  }
}

/** The project itself asks a form to send. */
export const ask = (form: HTMLElement): void => press([form])

/* What only opens, chooses, moves or shows. */
const NO_SEND =
  '[role="tab"], [role="combobox"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [role="spinbutton"], [aria-haspopup], [aria-expanded], [aria-pressed], [tabindex="-1"]'

function type({ target, isTrusted }: Event): void {
  if (!isTrusted || !(target instanceof Element)) return
  for (const sender of senders.keys()) {
    const form = sender.form()
    if (!form || belongsTo(form, target)) sender.onType()
    else sender.onElsewhere()
  }
}

export function heedPresses(): void {
  if (isListening) return
  isListening = true
  const options = { capture: true, passive: true }
  document.addEventListener(
    'submit',
    ({ target }) => {
      if (target instanceof HTMLFormElement) ask(target)
    },
    options,
  )
  document.addEventListener(
    'click',
    ({ target, isTrusted }) => {
      const button = isTrusted && target instanceof Element ? target.closest('button, a, [role="button"]') : null
      if (button && !button.matches(NO_SEND) && button.closest('[data-kept-word]') === null) press(formsOf(button))
    },
    options,
  )
  document.addEventListener(
    'keydown',
    ({ key, target, isTrusted, ctrlKey, metaKey }) => {
      if (!isTrusted || !(target instanceof Element)) return
      const isCommand = ctrlKey || metaKey
      const isSend =
        key === 'Enter' ? isCommand || target instanceof HTMLInputElement : isCommand && /^[sы]$/iu.test(key)
      if (isSend && !target.matches(NO_SEND)) press(formsOf(target))
    },
    options,
  )
  /* A paste into an editor is no `input`. */
  for (const name of ['input', 'paste', 'drop']) document.addEventListener(name, type, options)
  hearers.add(hear)
}

/* Anything but a plain refusal leaves in doubt what was written before it. */
const FAULT = 500

/* Of an error of `$fetch` too. */
const statusOf = (error: unknown): number | undefined => {
  const status = isObject(error) ? (error.statusCode ?? error.status) : undefined
  return typeof status === 'number' && status > 0 ? status : undefined
}

/** Called as the write starts: nothing leaves a device that is offline. */
export async function outcomeOf(answer: Promise<unknown>): Promise<Outcome> {
  const isOffline = !navigator.onLine
  try {
    const result = await answer
    if (!(result instanceof Response) || result.ok) return 'saved'
    return result.status >= FAULT ? 'unknown' : 'refused'
  } catch (error) {
    const status = statusOf(error)
    if (status === undefined) return isOffline ? 'refused' : 'unknown'
    return status >= FAULT ? 'unknown' : 'refused'
  }
}

async function follow(sender: Sender, heard: Heard, answer: Promise<Outcome>): Promise<void> {
  const outcome = await answer
  heard.pending -= 1
  heard.endedAt = performance.now()
  /* Of several steps one without an answer leaves all in doubt. */
  if (outcome === 'unknown' || (outcome === 'refused' && heard.worst === 'saved')) heard.worst = outcome
  if (heard.pending === 0) sender.onEnd(heard.worst)
}

function hear(answer: Promise<unknown>): void {
  let outcome: Promise<Outcome> | undefined
  for (const [sender, heard] of senders) {
    const isNext = heard.pending > 0 || performance.now() - heard.endedAt < NEXT_MS
    if (!isNext && !sender.isOwn()) continue
    if (!isNext) heard.worst = 'saved'
    heard.pending += 1
    sender.onStart(isNext)
    outcome ??= outcomeOf(answer)
    void follow(sender, heard, outcome)
  }
}

/** Follows the presses and the writes of a form while it is open; returns how to stop. */
export function followSending(sender: Sender): () => void {
  senders.set(sender, { pending: 0, endedAt: Number.NEGATIVE_INFINITY, worst: 'saved' })
  return () => senders.delete(sender)
}
