/* A VALUE THE PROJECT HAS NAMED, KEPT. It comes back by itself; only what was sent and not answered asks first. */

import { getCurrentScope, isRef, nextTick, onScopeDispose, toRaw, watch } from 'vue'

import { clone, isObject, isPlain, isSame } from '../../forms/values.ts'
import type { FoundValue } from '../index.ts'
import { type Keeper, keepers } from '../keepers.ts'
import { excerptOf } from './fields.ts'
import { filesIn, isSameShape, pack, type Shape, shapeOf, unpack } from './pack.ts'
import { heedSecrets, labelFor, secretKeys } from './secrets.ts'
import { outcomeOf } from './sending.ts'
import { NOTHING } from './stand.ts'
import { claim, giveBack, type Spot, startKeeping, survives, whenKnown } from './store.ts'

/** What is written: the value whole, or an object by its fields. */
interface KeptState {
  value?: unknown
  fields?: Record<string, unknown>
  shape: Shape
  files: string[]
  missing: string[]
  hasGaps: boolean
  excerpt: string
}

const NO_REST = { files: [] as string[], missing: [] as string[], hasGaps: false }

/* A list for a list, a text for a text; what is in them may differ. */
function isSameKind(left: unknown, right: unknown): boolean {
  const [one, other] = [shapeOf(left), shapeOf(right)]
  if (one === null || other === null) return true
  if (typeof one === 'string' || typeof other === 'string') return isSameShape(one, other)
  return Array.isArray(one) === Array.isArray(other)
}

/* Something of the one still stands in the other: changed or not, it is the same draft. */
const isStill = (sent: unknown, value: unknown, first: unknown): boolean =>
  isSame(sent, value) ||
  (isPlain(sent) &&
    isPlain(value) &&
    Object.keys(sent).some(
      (key) => isSame(sent[key], value[key]) && !isSame(sent[key], isPlain(first) ? first[key] : undefined),
    ))

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])
function stateOf(kept: unknown): KeptState | undefined {
  if (!isObject(kept) || !('value' in kept || isObject(kept.fields) || Array.isArray(kept.files))) return undefined
  return {
    ...('value' in kept && { value: kept.value }),
    ...(isObject(kept.fields) && { fields: kept.fields }),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- written by `shapeOf`, and only compared
    shape: (kept.shape ?? null) as Shape,
    files: listOf(kept.files),
    missing: listOf(kept.missing),
    hasGaps: kept.hasGaps === true,
    excerpt: typeof kept.excerpt === 'string' ? kept.excerpt : '',
  }
}

export function attachValue(found: FoundValue): void {
  const { held, options, work } = found
  const read = (): unknown => toRaw(isRef(held) ? held.value : held)
  const write = (value: unknown): void => {
    if (isRef(held)) held.value = value
    else if (isObject(held) && isObject(value)) {
      for (const name of Object.keys(held)) if (!(name in value)) Reflect.deleteProperty(held, name)
      Object.assign(held, value)
    }
  }
  let { first } = found
  /* Answered as written: it may stand here a moment longer. */
  let written: { value: unknown } | undefined
  /* On its way or without an answer, and what stands here is it, or was. */
  let sent: { value: unknown; kept: KeptState } | undefined
  /* The same from before the reload: it waits for an answer of the person. */
  let doubt: KeptState | undefined
  let offer: KeptState | undefined
  let isReturned = false
  let isSentBack = false
  let rest = NO_REST
  let isOver = false
  const spotNow = (): Spot => ({ name: `value ${found.key()}`, path: location.pathname })
  let spot = spotNow()

  function packed(value: unknown): KeptState | undefined {
    const kept: KeptState = { shape: shapeOf(first), ...NO_REST, files: [], missing: [], excerpt: '' }
    const entries: (readonly [string, unknown])[] = isPlain(value) ? Object.entries(value) : [[found.key(), value]]
    const secret = secretKeys(entries, options).found
    const fields: Record<string, unknown> = {}
    let isNamed = true
    for (const [name, item] of entries) {
      const label = secret.get(name)
      if (label !== undefined) {
        if (isSame(item, isPlain(first) ? first[name] : undefined)) continue
        kept.hasGaps = true
        kept.missing.push(label || labelFor(name, document))
        isNamed &&= kept.missing.at(-1) !== ''
        continue
      }
      try {
        fields[name] = pack(item)
      } catch {
        const names = filesIn(item)
        kept.files.push(...names)
        if (names.length > 0) continue
        kept.hasGaps = true
        isNamed = false
      }
    }
    if (!isNamed) kept.missing = []
    if (Object.keys(fields).length === 0 && kept.files.length === 0 && !kept.hasGaps) return undefined
    kept.excerpt = excerptOf(undefined, Object.values(fields))
    if (isPlain(value)) return { ...kept, fields }
    return found.key() in fields ? { ...kept, value: fields[found.key()] } : kept
  }
  const typedNow = (): KeptState | undefined => {
    const value = read()
    return isSame(value, first) || (written && isSame(value, written.value)) ? undefined : packed(value)
  }

  /* An object comes back by its fields: one that is gone, or holds something else by now, is left out. */
  function unpackObject(fields: Record<string, unknown>, shape: unknown): { value: object; isWhole: boolean } {
    const now = isPlain(first) ? first : {}
    const then = isPlain(shape) ? shape : {}
    const value: Record<string, unknown> = clone(now)
    let isWhole = true
    for (const [name, item] of Object.entries(fields)) {
      const own = unpack(item, now[name])
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- written by `shapeOf`
      const was = (then[name] ?? null) as Shape
      const isGone = name in then && !(name in now)
      if (isGone || !isSameShape(was, shapeOf(now[name])) || !isSameKind(own, now[name])) isWhole = false
      else value[name] = own
    }
    return { value, isWhole }
  }

  /** `undefined`: this build does not understand it, or there is nothing in it. */
  function unpacked(kept: KeptState): { value: unknown; rest: typeof NO_REST } | undefined {
    try {
      if (!kept.fields && !('value' in kept)) return undefined
      const { value, isWhole } = kept.fields
        ? unpackObject(kept.fields, kept.shape)
        : { value: unpack(kept.value, first), isWhole: true }
      if (isSame(value, first) || !isSameKind(value, first)) return undefined
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- of the kind of the first value, and `fits` has the last word
      if (options.fits?.(value as never) === false) return undefined
      const missing = isWhole ? kept.missing : []
      return { value, rest: { files: kept.files, missing, hasGaps: kept.hasGaps || !isWhole } }
    } catch {
      return undefined
    }
  }

  function show(): void {
    const next = doubt ?? offer
    Object.assign(work, NOTHING, {
      isOffered: next !== undefined && unpacked(next) !== undefined,
      excerpt: next?.excerpt ?? '',
      isSent: doubt !== undefined || isSentBack,
      isReturned: doubt === undefined && (isReturned || isSentBack),
      ...rest,
    })
  }

  function save(): object | undefined {
    const typed = typedNow()
    if (!doubt && sent && typed && isStill(sent.value, read(), first)) return { sent: typed }
    const waits = doubt ?? sent?.kept
    const draft = typed ?? offer
    return waits || draft ? { ...draft, ...(waits && { sent: waits }) } : undefined
  }

  function restore(): void {
    spot = spotNow()
    /* Somebody has been quicker than the answer about the session. */
    const isTouched = !isSame(read(), first)
    const kept = isTouched ? undefined : claim(spot)
    if (!isObject(kept)) return
    doubt = stateOf(kept.sent)
    const draft = stateOf(kept)
    const back = draft && unpacked(draft)
    if (back) {
      write(back.value)
      isReturned = true
      ;({ rest } = back)
    } else if (draft && !draft.fields && !('value' in draft)) {
      rest = { files: draft.files, missing: draft.missing, hasGaps: draft.hasGaps }
    }
    show()
  }

  const keeper: Keeper = { name: () => `value ${found.key()}`, save }

  Object.assign(work, {
    isKept: () => survives(keeper),
    bringBack() {
      const next = doubt ?? offer
      const back = next && unpacked(next)
      if (!next || !back) return
      const typed = typedNow()
      const isDoubt = next === doubt
      if (isDoubt) doubt = undefined
      else offer = undefined
      /* What stands here is another draft: they change places. */
      if (typed) {
        if (isSentBack) doubt = typed
        else offer = typed
      }
      sent = isDoubt ? { value: clone(back.value), kept: next } : undefined
      isSentBack = isDoubt
      isReturned = false
      write(back.value)
      ;({ rest } = back)
      show()
    },
    undo() {
      if (doubt) doubt = undefined
      else if (offer) offer = undefined
      else {
        write(clone(first))
        sent = undefined
        isReturned = isSentBack = false
        rest = NO_REST
      }
      show()
    },
    understood() {
      if (!work.isOffered) doubt = undefined
      rest = NO_REST
      show()
    },
  })

  found.forget = () => {
    first = clone(read())
    sent = doubt = offer = written = undefined
    isReturned = isSentBack = false
    rest = NO_REST
    show()
  }

  found.sending = async (call) => {
    const value = clone(read())
    const own = { value, kept: packed(value) ?? { shape: null, ...NO_REST, excerpt: '' } }
    const earlier = { sent, doubt, offer, isSentBack }
    sent = own
    doubt = offer = undefined
    show()
    const answer = call()
    const outcome = await outcomeOf(answer)
    if (isOver) {
      /* Given back as its component went: nobody else knows the answer. */
      const kept = outcome === 'unknown' ? undefined : claim(spot)
      if (isObject(kept) && outcome === 'refused') giveBack(spot, own.kept, '')
    } else if (sent === own && outcome !== 'unknown') {
      if (outcome === 'saved') {
        written = { value }
        sent = undefined
        isReturned = isSentBack = false
        rest = NO_REST
      } else ({ sent, doubt, offer, isSentBack } = earlier)
      show()
    }
    return answer
  }

  startKeeping()
  heedSecrets()
  keepers.add(keeper)
  /* Each key has its own draft: what stood here goes with the old one, unless the project has changed it already. */
  watch(
    found.key,
    () => {
      const kept = save()
      const value = clone(read())
      if (kept) giveBack(spot, kept, '')
      void nextTick(() => {
        if (isSame(read(), value)) write(clone(first))
        else first = clone(read())
        sent = doubt = offer = written = undefined
        isReturned = isSentBack = false
        rest = NO_REST
        show()
        whenKnown(restore)
      })
    },
    { flush: 'sync' },
  )
  if (getCurrentScope()) {
    onScopeDispose(() => {
      isOver = true
      keepers.delete(keeper)
      const waits = doubt ?? sent?.kept
      if (waits || offer) giveBack(spot, { ...offer, ...(waits && { sent: waits }) }, '')
    })
  }
  whenKnown(restore)
}
