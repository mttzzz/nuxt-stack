/* WHOSE FORM IT IS: the component that has it, and the ids it and those around it were given. So what was typed for one order does not come
   back in the same window of another. */

import type { ComponentInternalInstance } from 'vue'

import { isObject } from '../forms/values.ts'

const ID = /^id$|Id$/u
/* Made by the order of drawing: another one after the reload. */
const GENERATED = /^(?:v-|reka-)/u

function idIn(name: string, value: unknown): string | number | undefined {
  const id = isObject(value) && !Array.isArray(value) ? value.id : ID.test(name) ? value : undefined
  return typeof id === 'number' || (typeof id === 'string' && id !== '' && !GENERATED.test(id)) ? id : undefined
}

function idsAround(owner: ComponentInternalInstance | null): string[] {
  const ids: string[] = []
  for (let at = owner; at; at = at.parent) {
    for (const [name, value] of Object.entries(at.props)) {
      const id = idIn(name, value)
      if (id !== undefined) ids.push(`${name}=${id}`)
    }
  }
  return ids
}

export function placeOf(owner: ComponentInternalInstance | null): string {
  const { type } = owner ?? {}
  // oxlint-disable-next-line no-underscore-dangle -- the name of the file, which Vue gives a component
  return [type?.__name ?? type?.name ?? '', ...idsAround(owner)].join(' ')
}
