/* WHAT WAS NOT FINISHED IN A FORM THAT DOES NOT KNOW ITS RECORD: a plain `UForm`, and a `useEditForm` that creates. Nothing goes into the fields by
   itself: the person sees where he is and presses «Вернуть». What was sent is not offered at all, for it may be a payment. */

import { nextTick } from 'vue'

import { clone, isObject, isSame } from '../forms/values.ts'
import { type Change, marksOf, packFields, unpackFields, type Values } from './fields.ts'
import { followSending, isAsked } from './sending.ts'
import { claim, giveBack, isAlone, peek, whenKnown } from './store.ts'
import type { KeepFields, KeptWork } from './types.ts'
import { createWork, NOTHING, type Told } from './work.ts'

/* How long a form is quiet before its fields count as loaded. */
const QUIET_MS = 1_500

/** As Nuxt has written it into the page. */
function buildNow(): string | undefined {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Nuxt leaves it out of the types
  const { __NUXT__: page } = globalThis as { __NUXT__?: { config?: { app?: { buildId?: string } } } }
  return page?.config?.app?.buildId
}

export interface DraftSource {
  /** `undefined`: it cannot be told apart yet. */
  name: () => string | undefined
  /** The name holds an id or the form is the page itself: a record that differs is the same one, changed by somebody. */
  isSure: () => boolean
  now: () => Values
  /** What the fields held before the person changed them. */
  before: () => Values
  put: (changes: ReadonlyMap<string, Change>) => void
  form: () => HTMLElement | undefined
  keep: KeepFields
  /** The handler of the form has not finished. */
  isBusy: () => boolean
}

export interface Draft {
  /** `isOpen`: what is typed counts, not only what was offered or sent. */
  save: (isOpen?: boolean) => unknown
  /** The form is there, or holds other fields than before. */
  look: () => void
  /** Another form stands in its place now. */
  reset: () => void
  stop: () => void
  work: Told & KeptWork
}

interface Offer {
  kept: Record<string, unknown>
  fields: Map<string, Change>
}

/* The fields of the form as they were, or nearly: another build may have added one. */
function isSameForm(marks: Record<string, unknown>, before: Values, isSameBuild: boolean): boolean {
  const [then, now] = [Object.keys(marks), Object.keys(before)]
  const odd = [...then.filter((key) => !(key in before)), ...now.filter((key) => !(key in marks))]
  return odd.length === 0 || (!isSameBuild && odd.length <= Math.max(1, Math.min(then.length, now.length) / 4))
}

export function keepDraft(source: DraftSource, isKept: () => boolean): Draft {
  const work = createWork({ isKept, bringBack, insist, undo, understood })
  let offer: Offer | undefined
  /* Left alone by «Вернуть»: somebody has changed them. */
  let outdated = new Map<string, Change>()
  /* A write has started and no answer has come. */
  let isInDoubt = false
  let isGone = false
  let lastName: string | undefined
  let sent: { values: Values; offer: Offer | undefined; isOver: boolean } | undefined
  let quiet: ReturnType<typeof setTimeout> | undefined

  const show = (told: Partial<Told>): void => void Object.assign(work, NOTHING, { isSent: work.isSent }, told)
  const beforeNow = (): Values => (sent?.isOver ? sent.values : source.before())
  const hasDraft = (): boolean => {
    const [now, before] = [source.now(), beforeNow()]
    return offer !== undefined || Object.keys(now).some((key) => !isSame(now[key], before[key]))
  }

  const stop = followSending({
    isOwn: () => (isAsked() || source.isBusy()) && hasDraft(),
    onStart() {
      sent = { values: clone({ ...source.now() }), offer: offer ?? sent?.offer, isOver: false }
      offer = undefined
      outdated = new Map()
      show({})
      isInDoubt = true
    },
    onEnd(outcome) {
      if (isGone) stop()
      if (outcome === 'unknown') return
      isInDoubt = false
      if (isGone) {
        if (lastName === undefined) return
        claim(lastName)
        if (outcome === 'refused' && sent?.offer) giveBack(lastName, sent.offer.kept)
        return
      }
      if (outcome === 'saved') {
        if (sent) sent.isOver = true
        work.isSent = false
        return
      }
      /* Refused: it is not finished after all. */
      offer = sent?.offer
      sent = undefined
      if (offer) tellOffer(offer)
    },
  })
  /* A window closed by the person takes along what he typed in it. What was only offered waits for the right one, and what was sent for its
     answer. */
  function park(): void {
    const isSent = isInDoubt || work.isSent
    if (lastName === undefined || !(offer || isSent)) return
    const nothing = { fields: {}, marks: marksOf({ ...source.before() }, source.keep), build: buildNow() }
    giveBack(lastName, { ...(offer?.kept ?? nothing), isSent })
  }

  function tellOffer({ kept, fields }: Offer): void {
    const { files, hasGaps, excerpt } = unpackFields(kept, source.now())
    show({ isOffered: fields.size > 0, files, hasGaps, excerpt })
  }

  function find(): void {
    const name = source.name()
    const kept = name === undefined ? undefined : peek(name)
    lastName = name ?? lastName
    if (name === undefined || !isObject(kept) || offer !== undefined) return
    const marks = isObject(kept.marks) ? kept.marks : {}
    const before = { ...source.before() }
    if (!isAlone(name) || !isSameForm(marks, before, kept.build === buildNow())) return
    const own = marksOf(before, source.keep, source.form())
    const isSameRecord = Object.entries(own).every(([key, mark]) => mark === 0 || !marks[key] || marks[key] === mark)
    if (!isSameRecord && !source.isSure()) return
    clearTimeout(quiet)
    /* At once: it may be a payment. */
    if (kept.isSent === true) work.isSent = true
    if (isSameRecord) take(name, kept)
    /* It may still be loading. */
    else quiet = setTimeout(() => peek(name) === kept && take(name, kept), QUIET_MS)
  }

  function take(name: string, kept: Record<string, unknown>): void {
    claim(name)
    const now = source.now()
    const { fields } = unpackFields(kept, now)
    /* Written by now, or typed anew. */
    for (const [key, { to }] of fields) if (isSame(now[key], to)) fields.delete(key)
    if (fields.size === 0 && !(Array.isArray(kept.files) && kept.files.length > 0)) return
    offer = { kept, fields }
    tellOffer(offer)
  }

  function bringBack(): void {
    if (!offer) return
    const now = source.now()
    const { fields, kept } = offer
    offer = undefined
    const fitting = new Map<string, Change>()
    for (const [key, change] of fields) {
      if (isSame(now[key], change.to)) continue
      if (isSame(now[key], change.from)) fitting.set(key, change)
      else outdated.set(key, change)
    }
    source.put(fitting)
    void insistOnCleared(fitting)
    const { files, hasGaps } = unpackFields(kept, source.now())
    show({ files, hasGaps, isOutdated: outdated.size > 0 })
  }

  /* A list that depends on another one is cleared by a `watch` of the project right after both are filled. */
  async function insistOnCleared(filled: ReadonlyMap<string, Change>): Promise<void> {
    await nextTick()
    const now = source.now()
    const cleared = new Map([...filled].filter(([key, { to }]) => !isSame(now[key], to)))
    if (cleared.size > 0) source.put(cleared)
  }

  function insist(): void {
    const now = source.now()
    source.put(new Map(Array.from(outdated, ([key, { to }]) => [key, { from: now[key], to }])))
    outdated = new Map()
    work.isOutdated = false
  }

  function undo(): void {
    offer = undefined
    outdated = new Map()
    show({})
  }

  function understood(): void {
    outdated = new Map()
    isInDoubt = false
    if (sent && !sent.isOver) sent.isOver = true
    Object.assign(work, NOTHING)
  }

  return {
    work,
    save(isOpen = true) {
      const now = source.now()
      const before = beforeNow()
      const form = source.form()
      /* On its way, or without an answer: what was sent is not unfinished, only what he has typed since. */
      const packed = isOpen
        ? packFields({ now, before: isInDoubt && sent ? sent.values : before, keep: source.keep, form })
        : undefined
      const isSent = isInDoubt || work.isSent
      if (!packed && !offer && !isSent) return undefined
      const rest = offer?.kept
      const fields = { ...(isObject(rest?.fields) && rest.fields), ...packed?.fields }
      return {
        fields,
        files: [...(Array.isArray(rest?.files) ? rest.files : []), ...(packed?.files ?? [])],
        hasGaps: packed?.hasGaps === true || rest?.hasGaps === true,
        excerpt: packed?.excerpt || rest?.excerpt || '',
        marks: rest?.marks ?? marksOf({ ...before }, source.keep, form),
        build: rest?.build ?? buildNow(),
        isSent,
      }
    },
    look: () => whenKnown(find),
    reset() {
      park()
      offer = undefined
      outdated = new Map()
      sent = undefined
      isInDoubt = false
      clearTimeout(quiet)
      Object.assign(work, NOTHING)
    },
    stop() {
      clearTimeout(quiet)
      isGone = true
      if (!isInDoubt) stop()
      park()
    },
  }
}
