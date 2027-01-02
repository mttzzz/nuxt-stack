/* A VALUE IN THE STORAGE AND BACK. JSON, and on top of it what it loses: `undefined`, a date, a set, a `CalendarDate` of Nuxt UI. */

import { isObject, isPlain } from '../../forms/values.ts'

/** Cannot be written, or cannot be read by this build. */
export class Unkept extends Error {}

const TYPE = '~'
/* In the order the constructors of `CalendarDate`, `Time` and `CalendarDateTime` take them. */
const PARTS = ['year', 'month', 'day', 'hour', 'minute', 'second', 'millisecond']

const isCalendar = (value: object): boolean => ('day' in value || 'hour' in value) && !('timeZone' in value)

export function pack(value: unknown): unknown {
  if (value === undefined) return { [TYPE]: 'nothing' }
  if (['function', 'symbol', 'bigint'].includes(typeof value)) throw new Unkept()
  if (!isObject(value)) return value
  if (Array.isArray(value)) return value.map(pack)
  if (value instanceof Set) return { [TYPE]: 'set', value: [...value].map(pack) }
  if (value instanceof Map) return { [TYPE]: 'map', value: [...value].map(pack) }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Unkept()
    return { [TYPE]: 'date', value: value.getTime() }
  }
  if (isPlain(value)) {
    const own = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, pack(item)]))
    return TYPE in value ? { [TYPE]: 'object', value: own } : own
  }
  if (!isCalendar(value)) throw new Unkept()
  return { [TYPE]: 'calendar', value: PARTS.map((part) => value[part]).filter((part) => typeof part === 'number') }
}

/** `like`: what stands in its place now. The package does not know the class of a `CalendarDate` and takes it from there. */
export function unpack(kept: unknown, like: unknown): unknown {
  if (Array.isArray(kept)) {
    const items: readonly unknown[] = Array.isArray(like) ? like : []
    return kept.map((item, index) => unpack(item, items[index] ?? items[0]))
  }
  if (!isObject(kept)) return kept
  const own: Record<string, unknown> = isObject(like) ? like : {}
  const entries = (from: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(from).map(([key, item]) => [key, unpack(item, own[key])]))
  const { value } = kept
  switch (kept[TYPE]) {
    case undefined:
      return entries(kept)
    case 'nothing':
      return undefined
    case 'date':
      return new Date(Number(value))
    case 'set':
      return new Set(listOf(value))
    case 'map':
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- written by `pack`: each item is a key and its value
      return new Map(listOf(value) as [unknown, unknown][])
    case 'object':
      return isObject(value) ? entries(value) : undefined
    default:
      if (!Array.isArray(value) || typeof like !== 'object' || like === null) throw new Unkept()
      if (isPlain(like) || !isCalendar(like)) throw new Unkept()
      return Reflect.construct(like.constructor, value)
  }
}

function listOf(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Unkept()
  return value.map((item) => unpack(item, undefined))
}

/** Names of the files in a value. */
export function filesIn(value: unknown): string[] {
  if (value instanceof Blob) return 'name' in value ? [String(value.name)] : []
  if (Array.isArray(value)) return value.flatMap(filesIn)
  return isPlain(value) ? Object.values(value).flatMap(filesIn) : []
}

/** What a value is made of; `null`: nothing, which fits anything; `''`: an empty text, which a number, a day or a choice begins with. */
export type Shape = string | null | [Shape] | { [key: string]: Shape }

export function shapeOf(value: unknown): Shape {
  if (value === undefined || value === null) return null
  if (value === '') return ''
  if (Array.isArray(value)) return [value.length === 0 ? null : shapeOf(value[0])]
  if (isPlain(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shapeOf(item)]))
  if (value instanceof Set) return 'set'
  if (value instanceof Map) return 'map'
  return value instanceof Date ? 'date' : isObject(value) ? 'calendar' : typeof value
}

/** Whether a build that makes the one understands the other. */
export function isSameShape(left: Shape, right: Shape): boolean {
  if (left === null || right === null || left === right) return true
  if (typeof left === 'string' || typeof right === 'string') {
    return typeof left === typeof right && (left === '' || right === '')
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && isSameShape(left[0], right[0])
  }
  return Object.keys({ ...left, ...right }).every(
    (key) => key in left && key in right && isSameShape(left[key]!, right[key]!),
  )
}
