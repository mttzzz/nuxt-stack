/* WHAT WAS NOT FINISHED IN A FORM THAT DOES NOT KNOW ITS RECORD: a plain `UForm`, and a `useEditForm` that creates. Nothing goes into the fields by
   itself: the person sees where he is and presses «Вернуть». What was sent and not answered comes with a warning, for it may be a payment. */

import { nextTick } from 'vue'

import { clone, isObject, isSame } from '../../forms/values.ts'
import type { Change } from '../edits.ts'
import type { KeepFields } from '../types.ts'
import type { Work } from '../work.ts'
import {
  isAnother,
  joined,
  type KeptFields,
  marksOf,
  packFields,
  readFields,
  unpackFields,
  type Values,
} from './fields.ts'
import { followSending, type Outcome } from './sending.ts'
import { NOTHING } from './stand.ts'
import { claim, giveBack, isAlone, peek, type Spot, whenKnown } from './store.ts'

/** As Nuxt has written it into the page. */
function buildNow(): string | undefined {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Nuxt leaves it out of the types
  const { __NUXT__: page } = globalThis as { __NUXT__?: { config?: { app?: { buildId?: string } } } }
  return page?.config?.app?.buildId
}

export interface DraftSource {
  /** `undefined`: it cannot be told apart yet. */
  spot: () => Spot | undefined
  /** Of the window the form stands in. */
  title: () => string
  /** An id says whose it is: a record that differs is the same one, changed by somebody. */
  hasId: () => boolean
  now: () => Values
  /** What the fields held before the person changed them. */
  before: () => Values
  /** What they begin with, if not with that: one that creates starts empty after each save. */
  start?: () => Values
  put: (changes: ReadonlyMap<string, Change>) => void
  /** These values are written: what is typed from here on is another draft. */
  saved: (values: Values) => void
  form: () => HTMLElement | undefined
  keep: KeepFields
  /** The handler of the form has not finished. */
  isBusy: () => boolean
}

export interface Draft {
  /** `isOpen`: what is typed counts, not only what waits. */
  save: (isOpen?: boolean) => unknown
  /** The form is there, or its fields were filled before he has touched them. */
  look: () => void
  /** The project has filled the fields over what he did. */
  refilled: () => void
  /** The page has another address now: what waits belongs to the one before. */
  move: () => void
  /** Another form stands in its place now. */
  reset: () => void
  /** The handler of the form has ended; `isRefused`: the check of the fields has not let it run. */
  handled: (isRefused: boolean) => void
  /** Something waits for an answer. */
  isAsking: () => boolean
  stop: () => void
}

interface Written {
  sent?: KeptFields | undefined
  draft?: KeptFields | undefined
  marks: Record<string, unknown>
  build: unknown
}

/** What waits for an answer of the person. */
interface Waiting {
  /** Not finished. */
  offer: KeptFields | undefined
  /** Sent, and nobody knows whether it was written. */
  doubt: KeptFields | undefined
  /** The same once it stands in the fields again. */
  sent: KeptFields | undefined
}

/** A press that may send the form, and what came of it. */
interface Attempt {
  part: KeptFields
  values: Values
  /** `asked`: no write yet. `done`: written, or there was nothing to write. */
  state: 'asked' | 'flying' | 'unknown' | 'done'
  spot: Spot
  /** Another form stands here now. */
  isAway: boolean
  /** A refusal gives it back. */
  waiting: Waiting
}

/* The write of a handler that does not wait for it starts a moment after the handler has ended. */
const AFTER_MS = 100

/* A window closed while its write is on its way, and opened again: the answer comes to the one that holds the draft by then. */
const holders = new WeakMap<KeptFields, (outcome: Outcome) => void>()
/* Given back while the answer is still to come: it is known by the object itself. */
const parked = new WeakSet<object>()

function partOf(value: unknown): KeptFields | undefined {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- of this very page: the answer to its write is still to come
  return isObject(value) && parked.has(value) ? (value as unknown as KeptFields) : readFields(value)
}

/* The fields of the form as they were, or nearly: another build may have added one. */
function isSameForm(marks: Record<string, unknown>, before: Values, isSameBuild: boolean): boolean {
  const [then, now] = [Object.keys(marks), Object.keys(before)]
  const odd = [...then.filter((key) => !(key in before)), ...now.filter((key) => !(key in marks))]
  return odd.length === 0 || (!isSameBuild && odd.length <= Math.max(1, Math.min(then.length, now.length) / 4))
}

/** Something of what was sent still stands in the fields: changed or not, it is the same. */
const isStill = (sent: KeptFields, typed: KeptFields): boolean =>
  Object.entries(sent.fields).some(([key, pair]) => isSame(pair[1], typed.fields[key]?.[1]))

const isAny = ({ sent, draft }: Partial<Written>): boolean => sent !== undefined || draft !== undefined

const NO_REST = { files: [] as string[], missing: [] as string[], hasGaps: false }

export function keepDraft(source: DraftSource, work: Work): Draft {
  Object.assign(work, { bringBack, insist, undo, understood })
  const NOBODY: Waiting = { offer: undefined, doubt: undefined, sent: undefined }
  let waiting = NOBODY
  /* `doubt` was typed over other values, and no id says that it is of this record: he is only told, and it stays where it was. */
  let isStrange = false
  let attempt: Attempt | undefined
  /* The one whose write is on its way. */
  let flight: Attempt | undefined
  let isElsewhere = false
  /* Just brought back: what a slow record writes over is put there again. */
  let brought: KeptFields | undefined
  /* Left alone by «Вернуть»: somebody has changed them. */
  let outdated = new Map<string, Change>()
  /* What is missing of what was brought back. */
  let rest = NO_REST
  let base: Pick<Written, 'marks' | 'build'> | undefined
  let spot: Spot | undefined
  let title = ''
  let isGone = false

  const typedNow = (): KeptFields | undefined =>
    packFields({
      now: source.now(),
      before: source.before(),
      start: source.start?.(),
      keep: source.keep,
      form: source.form(),
    })
  /* Sent, and no answer yet, or none to be had. */
  const inDoubt = (): KeptFields | undefined =>
    attempt && !attempt.isAway && (attempt.state === 'flying' || attempt.state === 'unknown')
      ? attempt.part
      : waiting.sent

  function show(): void {
    const { offer, doubt, sent } = waiting
    const now = source.now()
    const next = doubt ?? offer
    const told = next && !isStrange ? unpackFields(next, now) : undefined
    const isOffered = Array.from(told?.fields ?? []).some(([key, { to }]) => !isSame(now[key], to))
    /* Written by now, or typed anew. */
    if (told && !doubt && !isOffered && told.files.length === 0 && !told.hasGaps)
      waiting = { ...waiting, offer: undefined }
    const { files, missing, hasGaps } = told && !isOffered ? told : rest
    Object.assign(work, NOTHING, {
      isOffered,
      excerpt: told?.excerpt ?? '',
      isSent: doubt !== undefined || sent !== undefined,
      isReturned: sent !== undefined && doubt === undefined,
      files,
      missing,
      hasGaps,
      isOutdated: outdated.size > 0,
    })
  }

  /* --- whether it was sent --- */

  const stopFollowing = followSending({
    form: source.form,
    onPress() {
      if (isGone) {
        stopFollowing()
        return
      }
      isElsewhere = false
      brought = undefined
      if (attempt?.state === 'flying' && !attempt.isAway) return
      attempt = attemptNow()
      /* Nothing leaves from here, and he sees it. */
      if (!navigator.onLine) attempt = undefined
    },
    onType() {
      brought = undefined
      if (attempt?.state === 'asked' || attempt?.state === 'done') attempt = undefined
    },
    onElsewhere() {
      isElsewhere = true
      if (isGone && attempt?.state !== 'flying') stopFollowing()
    },
    isOwn: () =>
      ((attempt?.state === 'asked' || attempt?.state === 'done') && !isElsewhere) || (!isGone && source.isBusy()),
    onStart() {
      attempt ??= attemptNow()
      if (!attempt) return
      attempt.state = 'flying'
      flight = attempt
      if (attempt.isAway) return
      if (isGone) {
        park()
        return
      }
      hold(attempt.part)
      waiting = { ...NOBODY, sent: waiting.sent }
      show()
    },
    onEnd(outcome) {
      const own = flight
      flight = undefined
      if (!own) return
      if (outcome === 'unknown') own.state = 'unknown'
      const holder = holders.get(own.part)
      if (holder) holder(outcome)
      else answerParked(own, outcome)
      if (isGone) stopFollowing()
    },
  })

  function attemptNow(): Attempt | undefined {
    const place = source.spot()
    const part = place && typedNow()
    if (!part) return undefined
    return {
      part,
      values: clone({ ...source.now() }),
      state: 'asked',
      spot: place,
      isAway: false,
      waiting: { ...(isStrange ? NOBODY : waiting), sent: inDoubt() },
    }
  }

  /** The answer about what is held here: sent from here, or from a window that was closed meanwhile. */
  function answered(part: KeptFields, outcome: Outcome): void {
    if (outcome === 'unknown') return
    const own = attempt?.part === part && !attempt.isAway ? attempt : undefined
    const isHere = own !== undefined || waiting.sent === part
    if (outcome === 'saved') {
      waiting = isHere ? NOBODY : { ...waiting, doubt: undefined }
      if (own) own.state = 'done'
      if (isHere) source.saved(own?.values ?? clone({ ...source.now() }))
    } else if (own) {
      ;({ waiting } = own)
      attempt = undefined
    } else if (isHere) waiting = { ...waiting, sent: undefined }
    else waiting = { ...waiting, doubt: undefined, offer: waiting.offer ?? part }
    show()
  }
  function hold(part: KeptFields): void {
    holders.set(part, (outcome) => {
      answered(part, outcome)
    })
  }

  /** Nobody has opened the window again. */
  function answerParked({ part, spot: place, waiting: earlier }: Attempt, outcome: Outcome): void {
    if (outcome === 'unknown') return
    const kept = claim(place)
    if (!isObject(kept)) return
    const left =
      kept.sent !== part
        ? kept
        : outcome === 'saved'
          ? { ...kept, sent: undefined }
          : { ...kept, sent: earlier.sent, draft: kept.draft ?? part }
    if (isAny(left)) giveBack(place, left, title)
  }

  /* --- where it waits --- */

  function written({ sent, draft }: Pick<Written, 'sent' | 'draft'>): Written | undefined {
    if (!isAny({ sent, draft })) return undefined
    const { marks, build } = (waiting.offer || waiting.doubt || waiting.sent ? base : undefined) ?? {
      marks: marksOf({ ...(source.start ?? source.before)() }, source.keep, source.form()),
      build: buildNow(),
    }
    return { sent, draft, marks, build }
  }

  /* A window closed by the person takes along what he typed in it. What was only offered waits for the next time, and what was sent for its
     answer. */
  function park(isWhole = true): void {
    const doubt = isStrange ? undefined : waiting.doubt
    const sent = doubt ?? (isWhole ? inDoubt() : undefined)
    const left = written({ sent, draft: waiting.offer })
    if (sent) {
      holders.delete(sent)
      parked.add(sent)
    }
    if (spot && left) giveBack(spot, left, source.title() || title)
  }

  function find(): void {
    const place = source.spot()
    if (place === undefined) return
    spot = place
    title = source.title()
    if (isStrange) {
      waiting = { ...waiting, doubt: undefined }
      isStrange = false
    }
    if (waiting.offer === undefined && waiting.doubt === undefined) take(place)
    show()
  }

  function take(place: Spot): void {
    const kept = peek(place)
    if (!isObject(kept)) return
    const { build } = kept
    const marks = isObject(kept.marks) ? kept.marks : {}
    const before = { ...(source.start ?? source.before)() }
    if (!isAlone(place.name) || !isSameForm(marks, before, build === buildNow())) return
    const own = marksOf(before, source.keep, source.form())
    const isOurs =
      source.hasId() || Object.entries(own).every(([key, mark]) => mark === 0 || !marks[key] || marks[key] === mark)
    const doubt = partOf(kept.sent)
    /* What was sent may have changed the values it started from. */
    isStrange = !isOurs && doubt !== undefined
    if (isStrange) waiting = { ...waiting, doubt }
    if (!isOurs) return
    claim(place)
    base = { marks, build }
    waiting = { ...waiting, doubt, offer: partOf(kept.draft) }
    if (doubt) hold(doubt)
  }

  /** He has answered about the one of another record: it is not told again. */
  function dismiss(): void {
    isStrange = false
    const kept = spot && claim(spot)
    if (isObject(kept) && kept.draft !== undefined) giveBack(spot!, { ...kept, sent: undefined }, title)
  }

  /* --- his answers --- */

  function bringBack(): void {
    const { doubt, offer } = waiting
    const next = doubt ?? offer
    if (!next || isStrange) return
    waiting = doubt ? { ...waiting, doubt: undefined } : { ...waiting, offer: undefined }
    const typed = typedNow()
    /* What stands here is another thing: they change places, and nothing of the one gets into the other. */
    if (typed && isAnother(next, typed)) {
      waiting = inDoubt()
        ? { ...waiting, doubt: typed, sent: undefined }
        : { ...waiting, offer: joined(waiting.offer, typed) }
      attempt = undefined
      const { fields } = unpackFields(typed, source.now())
      source.put(new Map(Array.from(fields, ([key, { from, to }]) => [key, { from: to, to: from }])))
    }
    if (doubt) waiting = { ...waiting, sent: doubt }
    brought = next
    fill(next)
  }

  function fill(part: KeptFields): void {
    const now = source.now()
    const { fields, files, missing, hasGaps } = unpackFields(part, now)
    const fitting = new Map<string, Change>()
    outdated = new Map()
    for (const [key, change] of fields) {
      if (isSame(now[key], change.to)) continue
      if (isSame(now[key], change.from)) fitting.set(key, change)
      else outdated.set(key, change)
    }
    source.put(fitting)
    void insistOnCleared(fitting)
    rest = { files, missing, hasGaps }
    show()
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
    show()
  }

  function answerNext(): void {
    if (isStrange) dismiss()
    if (waiting.doubt) waiting = { ...waiting, doubt: undefined }
    else waiting = { ...waiting, offer: undefined }
    outdated = new Map()
    rest = NO_REST
  }

  function undo(): void {
    if (!waiting.doubt && !waiting.offer) waiting = NOBODY
    answerNext()
    show()
  }

  function understood(): void {
    /* What is offered is another question. */
    if (work.isOffered) rest = NO_REST
    else answerNext()
    show()
  }

  return {
    isAsking: () => waiting.offer !== undefined || waiting.doubt !== undefined,
    save(isOpen = true) {
      const typed = isOpen ? typedNow() : undefined
      if (isStrange) return typed && written({ sent: waiting.doubt, draft: typed })
      const { offer, doubt } = waiting
      /* Pressed, and it has not come to a write: nobody knows whether it will. */
      if (typed && attempt?.state === 'asked' && isSame(attempt.values, { ...source.now() })) {
        return written({ sent: typed, draft: offer })
      }
      const sent = inDoubt()
      if (sent && typed && isStill(sent, typed)) return written({ sent: typed, draft: offer })
      return written({ sent: doubt ?? sent, draft: typed ? joined(offer, typed) : offer })
    },
    look: () => whenKnown(find),
    refilled() {
      if (brought) fill(brought)
      else whenKnown(find)
    },
    move() {
      park(false)
      if (waiting.offer || waiting.doubt) waiting = { ...NOBODY, sent: waiting.sent }
      isStrange = false
      base = undefined
      whenKnown(find)
    },
    reset() {
      park()
      waiting = NOBODY
      isStrange = false
      brought = base = undefined
      if (attempt?.state === 'flying') attempt.isAway = true
      else attempt = undefined
      outdated = new Map()
      rest = NO_REST
      Object.assign(work, NOTHING)
    },
    handled(isRefused) {
      const own = attempt
      if (own?.state !== 'asked') return
      if (isRefused) {
        attempt = undefined
        return
      }
      setTimeout(() => {
        if (attempt !== own || own.state !== 'asked' || isGone) return
        /* Nothing to write: a search, a filter. */
        own.state = 'done'
        source.saved(own.values)
      }, AFTER_MS)
    },
    stop() {
      if (isGone) return
      isGone = true
      if (attempt?.state !== 'asked' && attempt?.state !== 'flying') stopFollowing()
      park()
    },
  }
}
