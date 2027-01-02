/* WHAT NEVER GETS INTO THE STORAGE: passwords, codes, cards, keys of somebody's service and whatever the project has marked. What has been seen
   as a secret stays one: its field may be gone by the time the page leaves, closed with its tab, and the state of the form still holds it.
   `autocomplete="off"` says nothing: Nuxt UI gives it to every `UInput`. */

import { isObject } from '../forms/values.ts'
import { isSecretPhrase, isSecretValue, spoken } from './secret-words.ts'
import type { KeepFields } from './types.ts'

const AUTOCOMPLETE = /password|one-time-code|cc-/u
const NEVER = '[data-kept="never"]'
const ALWAYS = '[data-kept="always"]'

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
const isField = (target: unknown): target is Field =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement

/** A field that was seen on the page. */
interface Seen {
  form: WeakRef<Element> | undefined
  path: string
  /** The field of the form, if the control has its name. */
  name: string
  value: string
  /** `false`: the project has said that it is none. */
  isSecret: boolean
}
const seen = new Set<Seen>()
const byElement = new WeakMap<Element, Map<string, Seen>>()

const rootOf = (name: string): string => name.replace(/[.[].*$/su, '')

function phrasesOf(field: Field): string[] {
  const told = (attribute: string, isWanted = (_id: string): boolean => true): (string | null | undefined)[] =>
    (field.getAttribute(attribute) ?? '')
      .split(' ')
      .filter(isWanted)
      .map((id) => document.getElementById(id)?.textContent)
  return [
    ...Array.from(field.labels ?? [], (label) => label.textContent),
    ...told('aria-labelledby'),
    /* The hint of `UFormField`; its description is prose and speaks of other things too. */
    ...told('aria-describedby', (id) => id.endsWith('-hint')),
    field.ariaLabel,
    field.getAttribute('placeholder'),
    spoken(field.name),
  ].filter((phrase) => typeof phrase === 'string')
}

function isSecretField(field: Field): boolean {
  if (field.type === 'password' || AUTOCOMPLETE.test(field.autocomplete)) return true
  /* The hidden twin of a list holds the id of what is chosen. */
  if (field instanceof HTMLSelectElement || field.type === 'hidden' || field.tabIndex < 0) return false
  const isNumber = field.type === 'number' || field.role === 'spinbutton'
  return isSecretValue(field.value) || phrasesOf(field).some((phrase) => isSecretPhrase(phrase, isNumber))
}

function note(element: Element, name: string, value: string, isSecret: boolean): void {
  const own = byElement.get(element) ?? new Map<string, Seen>()
  byElement.set(element, own)
  const before = own.get(name)
  if (before) {
    before.value = value
    return
  }
  const form = element.closest('form')
  const fresh = { form: form ? new WeakRef(form) : undefined, path: location.pathname, name, value, isSecret }
  own.set(name, fresh)
  seen.add(fresh)
}

/* Of this page only. Not with its form: the state of a closed window may live on. */
function forget(): void {
  for (const one of seen) if (one.path !== location.pathname) seen.delete(one)
}

/** Looks at the page: before a press may take a field away, and as the page leaves. */
function look(): void {
  forget()
  for (const region of document.querySelectorAll(NEVER)) {
    const fields = [...(isField(region) ? [region] : []), ...region.querySelectorAll<Field>('input, textarea, select')]
    /* A list or an editor with no name: which field of the form it is cannot be told. */
    if (fields.length === 0) note(region, '', '?', true)
    for (const field of fields) note(field, rootOf(field.name), field.value, true)
  }
  for (const field of document.querySelectorAll<Field>('input, textarea')) {
    const name = rootOf(field.name)
    if (byElement.get(field)?.has(name)) note(field, name, field.value, true)
    else if (field.closest(ALWAYS) !== null && field.type !== 'password') {
      if (name !== '') note(field, name, '', false)
    } else if (isSecretField(field)) note(field, name, field.value, true)
  }
}

const LEAVING = new Set(['Enter', 'Tab', 'Escape'])
let isHeeding = false
export function heedSecrets(): void {
  if (isHeeding) return
  isHeeding = true
  const options = { capture: true, passive: true }
  for (const type of ['focusin', 'pointerdown']) document.addEventListener(type, look, options)
  document.addEventListener(
    'keydown',
    ({ key, target }) => {
      if (LEAVING.has(key) || (key.startsWith('Arrow') && !isField(target))) look()
    },
    options,
  )
  document.addEventListener(
    'input',
    ({ target }) => {
      if (!isField(target)) return
      const own = byElement.get(target)?.get(rootOf(target.name))
      if (own) own.value = target.value
      /* Filled without ever being entered: by the browser. */
      else if (target.type === 'password') note(target, rootOf(target.name), target.value, true)
    },
    options,
  )
}

/* All the forms of a page are written one after another. */
let isFresh = false
function secretsNow(): Seen[] {
  if (!isFresh) {
    look()
    isFresh = true
    queueMicrotask(() => {
      isFresh = false
    })
  }
  return [...seen]
}

/* Shorter ones are found everywhere. */
const TELLING = 3
function holds(value: unknown, told: string): boolean {
  if (value instanceof Set || value instanceof Map) return holds([...value], told)
  if (Array.isArray(value)) return value.some((item) => holds(item, told))
  if (isObject(value)) return Object.values(value).some((item) => holds(item, told))
  return (typeof value === 'string' || typeof value === 'number') && String(value) === told
}

/** A field of the state with a name of a secret and something in it; also inside a list or an object. */
function isNamedSecret(key: string, value: unknown, isInner = false): boolean {
  if (Array.isArray(value)) return value.some((item) => isNamedSecret(key, item, isInner))
  if (isObject(value)) return Object.entries(value).some(([name, item]) => isNamedSecret(name, item, true))
  if (value === '' || (typeof value !== 'string' && typeof value !== 'number')) return false
  /* The row of a list has a `key` for drawing. */
  return !(isInner && /^key$/iu.test(key)) && isSecretPhrase(spoken(key), typeof value === 'number')
}

/** Names of fields that must not be kept, out of all the fields of a form with what stands and stood in them. */
export function secretKeys(
  fields: readonly (readonly [key: string, ...values: unknown[]])[],
  { never = [], always = [] }: KeepFields,
  /* Where the form stands on the page; without it every secret that is in no other form counts. */
  form?: Element,
): { found: ReadonlySet<string>; isLost: boolean } {
  const all = secretsNow()
  const isOurs = ({ form: own }: Seen): boolean => (form === undefined ? own === undefined : own?.deref() === form)
  const secrets = all.filter(({ isSecret }) => isSecret)
  const allowed = new Set([...always, ...all.filter((one) => !one.isSecret && isOurs(one)).map(({ name }) => name)])
  const found = new Set<string>(never)
  const met = new Set<Seen>()
  for (const [key, ...values] of fields) {
    for (const secret of secrets) {
      const isIt =
        (secret.name === key && isOurs(secret)) ||
        (secret.value.length >= TELLING && values.some((value) => holds(value, secret.value)))
      if (!isIt) continue
      met.add(secret)
      found.add(key)
    }
    if (!allowed.has(key) && values.some((value) => isNamedSecret(key, value))) found.add(key)
  }
  for (const key of always) found.delete(key)
  return {
    found,
    /* A secret of this form was on the screen, and which of its fields it is cannot be told: then any may be it. */
    isLost: secrets.some(
      (secret) =>
        secret.value !== '' && !met.has(secret) && ![...always, ...never].includes(secret.name) && isOurs(secret),
    ),
  }
}
