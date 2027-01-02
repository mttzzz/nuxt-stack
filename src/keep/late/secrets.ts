/* WHAT NEVER GETS INTO THE STORAGE: passwords, codes, cards, keys of somebody's service and whatever the project has marked. What has been seen
   as a secret stays one: its field may be gone by the time the page leaves, closed with its tab, and the state of the form still holds it.
   `autocomplete="off"` says nothing: Nuxt UI gives it to every `UInput`. */

import { isObject } from '../../forms/values.ts'
import type { KeepFields } from '../types.ts'
import { formAround } from './belonging.ts'
import { hasKeyInside, isSecretPhrase, isSecretValue, spoken } from './secret-words.ts'

const AUTOCOMPLETE = /password|one-time-code|cc-/u
const NEVER = '[data-kept="never"]'
const ALWAYS = '[data-kept="always"]'

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
const isField = (target: unknown): target is Field =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement

/** A field that was seen on the page. */
interface Seen {
  element: WeakRef<Element>
  form: WeakRef<Element> | undefined
  /** As the person knows it. */
  label: string
  /** Shown to him and not typed by him: an address to copy. */
  isShown: boolean
  /** The field of the form, if the control has its name. */
  name: string
  value: string
  /** `false`: the project has said that it is none. */
  isSecret: boolean
}
const seen = new Set<Seen>()
const byElement = new WeakMap<Element, Map<string, Seen>>()

const rootOf = (name: string): string => name.replace(/[.[].*$/su, '')

const LABEL = 60
const labelOf = (field: Field): string =>
  (field.labels?.[0]?.textContent || field.ariaLabel || field.getAttribute('placeholder') || '')
    .trim()
    .replace(/[\s:*]+$/u, '')
    .slice(0, LABEL)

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
  const phrases = phrasesOf(field)
  return isSecretValue(field.value, phrases) || phrases.some((phrase) => isSecretPhrase(phrase, isNumber))
}

function note(element: Element, name: string, value: string, isSecret: boolean): void {
  const own = byElement.get(element) ?? new Map<string, Seen>()
  byElement.set(element, own)
  const isShown = isField(element) && !(element instanceof HTMLSelectElement) && (element.readOnly || element.disabled)
  const before = own.get(name)
  if (before) {
    Object.assign(before, { value, isShown })
    seen.add(before)
    return
  }
  const form = formAround(element)
  const fresh: Seen = {
    element: new WeakRef(element),
    form: form ? new WeakRef(form) : undefined,
    label: isField(element) ? labelOf(element) : '',
    isShown,
    name,
    value,
    isSecret,
  }
  own.set(name, fresh)
  seen.add(fresh)
}

/* Shorter values are found everywhere. */
const TELLING = 3

/** Looks at the page: before a press may take a field away, and as the page leaves. What was a secret once stays one for the life of the page,
 *  whatever its address by then: the state of a form that is gone may live on. */
function look(): void {
  for (const one of seen) {
    if (one.value.length < TELLING && one.element.deref()?.isConnected !== true) seen.delete(one)
  }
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

function holds(value: unknown, told: string): boolean {
  if (value instanceof Set || value instanceof Map) return holds([...value], told)
  if (Array.isArray(value)) return value.some((item) => holds(item, told))
  if (isObject(value)) return Object.values(value).some((item) => holds(item, told))
  return (typeof value === 'string' || typeof value === 'number') && String(value) === told
}

/** Whether one of the texts in a value is such. */
function textIn(value: unknown, isSuch: (text: string) => boolean): boolean {
  if (typeof value === 'string') return isSuch(value)
  if (value instanceof Set || value instanceof Map) return textIn([...value], isSuch)
  return isObject(value) && Object.values(value).some((item) => textIn(item, isSuch))
}

/** What the person calls a field of the state, if its control has its name. */
export function labelFor(key: string, form: ParentNode): string {
  for (const field of form.querySelectorAll<Field>('input[name], textarea[name], select[name]')) {
    if (rootOf(field.name) === key) return labelOf(field)
  }
  return ''
}

/** A field of the state with a name of a secret and something in it; also inside a list or an object. */
function isNamedSecret(key: string, value: unknown, isInner = false): boolean {
  if (Array.isArray(value)) return value.some((item) => isNamedSecret(key, item, isInner))
  if (isObject(value)) return Object.entries(value).some(([name, item]) => isNamedSecret(name, item, true))
  if (value === '' || (typeof value !== 'string' && typeof value !== 'number')) return false
  /* The row of a list has a `key` for drawing. */
  return !(isInner && /^key$/iu.test(key)) && isSecretPhrase(spoken(key), typeof value === 'number')
}

/** Fields that must not be kept, with their labels, out of all the fields of a form with what stands and stood in them. `isLost`: nothing of it. */
export function secretKeys(
  fields: readonly (readonly [key: string, ...values: unknown[]])[],
  { never = [], always = [] }: KeepFields,
  /* Where the form stands on the page; without it every secret that is in no other form counts. */
  form?: Element,
): { found: ReadonlyMap<string, string>; isLost: boolean } {
  const all = secretsNow()
  const isOurs = ({ form: own }: Seen): boolean => (form === undefined ? own === undefined : own?.deref() === form)
  const secrets = all.filter(({ isSecret }) => isSecret)
  const allowed = new Set([...always, ...all.filter((one) => !one.isSecret && isOurs(one)).map(({ name }) => name)])
  const found = new Map<string, string>(never.map((key) => [key, '']))
  const leaveOut = (key: string, label = ''): void => void found.set(key, found.get(key) || label)
  const met = new Set<Seen>()
  for (const [key, ...values] of fields) {
    for (const secret of secrets) {
      const isIt =
        (secret.name === key && isOurs(secret)) ||
        (secret.value.length >= TELLING && values.some((value) => holds(value, secret.value)))
      if (!isIt) continue
      met.add(secret)
      leaveOut(key, secret.label)
    }
    if (!allowed.has(key) && values.some((value) => isNamedSecret(key, value) || textIn(value, hasKeyInside)))
      leaveOut(key)
  }
  for (const key of always) found.delete(key)
  return {
    found,
    /* A secret of this form was on the screen, and which of its fields it is cannot be told: then any may be it. */
    isLost: secrets.some(
      (secret) =>
        secret.value !== '' &&
        !secret.isShown &&
        !met.has(secret) &&
        ![...always, ...never].includes(secret.name) &&
        isOurs(secret) &&
        (form !== undefined || secret.element.deref()?.isConnected === true),
    ),
  }
}
