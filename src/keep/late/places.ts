/* WHOSE FORM IT IS: the address of its page, the component that has it, and the ids it and those around it were given. So what was typed for one
   order does not come back in the same window of another. */

import type { ComponentInternalInstance } from 'vue'

import { isObject } from '../../forms/values.ts'
import { keeping, type Route } from '../keepers.ts'

const ID = /^id$|Id$/u
/* Made by the order of drawing: another one after the reload. */
const GENERATED = /^(?:v-|reka-)/u

function idIn(name: string, value: unknown): string | number | undefined {
  const id = isObject(value) && !Array.isArray(value) ? value.id : ID.test(name) ? value : undefined
  return typeof id === 'number' || (typeof id === 'string' && id !== '' && !GENERATED.test(id)) ? id : undefined
}

function around(owner: ComponentInternalInstance | null): ComponentInternalInstance[] {
  const all: ComponentInternalInstance[] = []
  for (let at = owner; at; at = at.parent) all.push(at)
  return all
}

export function idsAround(owner: ComponentInternalInstance | null): string[] {
  return around(owner).flatMap(({ props }) =>
    Object.entries(props).flatMap(([name, value]) => {
      const id = idIn(name, value)
      return id === undefined ? [] : [`${name}=${id}`]
    }),
  )
}

export function placeOf(owner: ComponentInternalInstance | null): string {
  const { type } = owner ?? {}
  // oxlint-disable-next-line no-underscore-dangle -- the name of the file, which Vue gives a component
  return [type?.__name ?? type?.name ?? '', ...idsAround(owner)].join(' ')
}

export interface Address {
  /** The path of its page, with the ids in the query. */
  where: () => string
  /** The record this page is of: the parameters in its own part of the path. Empty for a form outside the pages. */
  record: () => string
  hasId: () => boolean
}

const list = (from: object | undefined, isWanted: (name: string) => boolean): string =>
  Object.entries(from ?? {})
    .filter(([name]) => isWanted(name))
    .map(([name, value]) => `${name}=${String(value)}`)
    .join('&')

/** `route`: asked for in the setup, the page of a component is known only there. */
export function addressOf(
  owner: ComponentInternalInstance | null,
  route: Route | undefined = keeping.route?.(),
): Address {
  const types = new Set<unknown>(around(owner).map(({ type }) => type))
  /* A page with pages inside stays while those change. */
  const page = route?.matched.find(({ components }) => Object.values(components ?? {}).some((one) => types.has(one)))
  const own = new Set(page?.path.match(/(?<=:)\w+/gu))
  const record = (): string => list(route?.params, (name) => own.has(name))
  const asked = (): string => list(route?.query, (name) => ID.test(name))
  return {
    where: () => [route?.path ?? location.pathname, asked()].filter((part) => part !== '').join('?'),
    record,
    hasId: () => record() !== '' || asked() !== '',
  }
}
