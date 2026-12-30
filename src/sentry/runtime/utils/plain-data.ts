import { toRaw } from 'vue'

import { attempt } from './log-call.ts'

/* ANY VALUE AS PLAIN DATA for an event: arguments of a logger and of the console are foreign, with cycles, DOM nodes and getters that throw. The
   shape is the one the Sentry SDK gives. State of Vue is read past its proxy: a line in the console must not subscribe the effect that writes
   it to all the state it has printed. */

const MAX_DEPTH = 8
/** Of one list or object: a long one must not take the room of its neighbours. */
const MAX_FIELDS = 1000

const stateOf = (error: unknown): string => {
  try {
    return `**non-serializable** (${String(error)})`
  } catch {
    return '**non-serializable**'
  }
}

/** `button#save.primary[type="submit"]` with up to four elements above it. */
export function elementPath(element: Element): string {
  const path: string[] = []
  let length = 0
  /* The limits are the SDK's: the texts stay as they were. */
  for (let node: Element | null = element; node && path.length < 5; node = node.parentElement) {
    const tag = node.localName
    let text = tag
    const id = node.getAttribute('id')
    if (id) text += `#${id}`
    for (const name of node.classList) text += `.${name}`
    for (const name of ['aria-label', 'type', 'name', 'title', 'alt']) {
      const value = node.getAttribute(name)
      if (value) text += `[${name}="${value}"]`
    }
    if (tag === 'html' || (path.length > 0 && length + text.length >= 80)) break
    length += text.length + 3
    path.unshift(text)
  }
  return path.join(' > ')
}

/** What is told of a value that is not looked into: `[object Order]`, `[Function: save]`. */
export function nameOf(value: unknown): string {
  try {
    if (value === window) return '[Window]'
    if (value === document) return '[Document]'
    if (value instanceof HTMLElement) return `[HTMLElement: ${elementPath(value)}]`
    if (typeof value === 'function') return `[Function: ${value.name || '<anonymous>'}]`
    if (typeof value === 'bigint') return `[BigInt: ${value}]`
    if (typeof value !== 'object' || value === null) return `[${String(value)}]`
    if ('__v_isVNode' in value) return '[VueVNode]'
    /* A component: behind it is the whole application. */
    if ('$options' in value) return '[VueViewModel]'
    const prototype: unknown = Object.getPrototypeOf(value)
    return `[object ${prototype === null ? 'null prototype' : (Reflect.get(Object(prototype), 'constructor')?.name ?? '')}]`
  } catch (error) {
    return stateOf(error)
  }
}

/* Of an error and of an event what tells of them is not among their own fields. */
function fieldsOf(value: object): object {
  if (value instanceof Error) {
    const { message, name, stack } = value
    return Object.assign({ message, name, stack }, value)
  }
  if (value instanceof Event) {
    const { type, target, currentTarget } = value
    const detail: unknown = Reflect.get(value, 'detail')
    return Object.assign({ type, target, currentTarget }, detail ? { detail } : {}, value)
  }
  return value
}

/** `room`: how many values are told at most: a whole store given to a logger must stop neither the tab nor the event. */
export function plainFields(root: object, room: number): Record<string, unknown> {
  let left = room
  const above = new Set<object>()

  function visit(given: unknown, depth: number): unknown {
    const value = attempt(() => toRaw(given)) ?? given
    if (value === null || ['undefined', 'string', 'boolean'].includes(typeof value) || Number.isFinite(value))
      return value
    const name = nameOf(value)
    if (typeof value !== 'object' || value === null || !name.startsWith('[object ')) return name
    /* Megabytes, and they tell nothing. */
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return name
    if (depth === 0) return name.replace('object ', '')
    if (above.has(value)) return '[Circular ~]'
    above.add(value)
    try {
      if ('toJSON' in value && typeof value.toJSON === 'function') return visit(value.toJSON(), depth - 1)
      const fields = fieldsOf(value)
      const told: Record<string, unknown> = Array.isArray(value) ? Object.assign([]) : {}
      /* Not `Object.keys`: it would name every item of a long list. */
      const names = Array.isArray(value)
        ? Array.from({ length: Math.min(value.length, MAX_FIELDS + 1) }, (_item, index) => String(index))
        : Object.keys(fields)
      for (const [index, key] of names.entries()) {
        if ((left -= 1) < 0 || index === MAX_FIELDS) {
          told[key] = '[MaxProperties ~]'
          break
        }
        try {
          told[key] = visit(Reflect.get(fields, key), depth - 1)
        } catch (error) {
          told[key] = stateOf(error)
        }
      }
      return told
    } catch (error) {
      return stateOf(error)
    } finally {
      above.delete(value)
    }
  }
  /* The root is an object of ours, a throwing one is only inside. */
  return Object.assign({}, visit(root, MAX_DEPTH))
}
