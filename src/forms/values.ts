/* VALUES OF FORM FIELDS: when two are the same, and a copy of one. */

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

export const isPlain = (value: unknown): value is Record<string, unknown> => {
  if (!isObject(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/* Lists, objects and dates compare by content, Nuxt UI dates (`CalendarDate`, `Time`) by fields,
   and a file, whose content is not visible, by being the same object. `null` and `undefined` are one "empty":
   a cleared select yields the latter, while the database stores the former. */
export function isSame(left: unknown, right: unknown): boolean {
  if (Object.is(left ?? null, right ?? null)) return true
  if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime()
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => isSame(item, right[index]))
  }
  /* By what is in them, in its order. */
  if ((left instanceof Set && right instanceof Set) || (left instanceof Map && right instanceof Map)) {
    return isSame([...left], [...right])
  }
  if (!isObject(left) || !isObject(right)) return false
  const keys = Object.keys({ ...left, ...right })
  if (!(isPlain(left) && isPlain(right)) && (left.constructor !== right.constructor || keys.length === 0)) return false
  return keys.every((key) => isSame(left[key], right[key]))
}

/* A copy of the field value: `v-model` edits nested lists in place and would corrupt the cached record.
   Not `structuredClone`: it does not accept proxies, and vue-query data are proxies. */
export function clone<T>(value: T): T
export function clone(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item: unknown) => clone(item))
  if (value instanceof Set) return new Set(clone([...value]))
  if (value instanceof Map) return new Map(clone([...value]))
  if (!isPlain(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]))
}
