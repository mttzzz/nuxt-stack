/* WHAT NEVER GETS INTO THE STORAGE: passwords, codes, cards, keys of somebody's service. The last stand in plain text fields, so they are told
   by words too: by the label, the hint and the name of the field, by the key in the state of the form. Better one field too few than a key in
   the storage. `autocomplete="off"` says nothing: Nuxt UI gives it to every `UInput`. */

import { isObject } from '../forms/values.ts'
import type { KeepFields } from './types.ts'

const WORDS =
  /(?<![а-яё])(?:ключ(?:а|и|ей|у|ом|е)?(?![а-яё])|секрет|токен|парол|(?:код|пин)(?:а|ы|ов|у|ом|е)?(?![а-яё]))|(?<![a-z])(?:(?:api|access|private) ?keys?|keys?|secrets?|tokens?|passwords?|passwd|passphrase|pin ?codes?|pins?|otp|cvv|cvc|credentials?)(?![a-z])/iu
/* A number of tokens is no secret. */
const AMOUNTS = /токен[а-яё]*|tokens?/giu
/* The row of a list has a `key` for drawing. */
const ROW_KEY = /^key$/iu
const AUTOCOMPLETE = /password|one-time-code|cc-/u
/* A run of letters and digits with no space: a key pasted from somewhere. An address of a page or a mailbox is none. */
const RUN = /^(?=.*[a-z])(?=.*\d)(?!.*:\/\/)[^\s@]{21,}$/iu

const spoken = (name: string): string => name.replaceAll(/(?<=[a-z\d])(?=[A-Z])/gu, ' ').replaceAll(/[_.-]/gu, ' ')
const isSecretWord = (words: string, isNumber: boolean): boolean =>
  WORDS.test(isNumber ? words.replaceAll(AMOUNTS, '') : words)

type Field = HTMLInputElement | HTMLTextAreaElement
const isField = (target: unknown): target is Field =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement

/* «Показать пароль» makes a text field of it. */
const passwords = new WeakSet<Element>()
let isHeeding = false
export function heedPasswords(): void {
  if (isHeeding) return
  isHeeding = true
  document.addEventListener(
    'input',
    ({ target }) => {
      if (target instanceof HTMLInputElement && target.type === 'password') passwords.add(target)
    },
    { capture: true, passive: true },
  )
}

function wordsOf(field: Field): string {
  const labelled = (field.getAttribute('aria-labelledby') ?? '').split(' ').map((id) => document.getElementById(id))
  return [
    ...Array.from(field.labels ?? [], (label) => label.textContent),
    ...labelled.map((label) => label?.textContent),
    field.ariaLabel,
    field.placeholder,
    spoken(field.name),
  ].join(' ')
}

function isSecretField(field: Field): boolean {
  if (passwords.has(field) || field.type === 'password' || AUTOCOMPLETE.test(field.autocomplete)) return true
  /* The project has answered. */
  if (field.closest('[data-kept="always"]') !== null) return false
  if (RUN.test(field.value)) return true
  const isNumber = field.type === 'number' || field.role === 'spinbutton'
  return isSecretWord(wordsOf(field), isNumber)
}

interface Secret {
  element: Element
  /** The field of the form, if the control has its name. */
  name: string
  value: string
}
interface Scan {
  secrets: Secret[]
  allowed: ReadonlySet<string>
}

const rootOf = (name: string): string => name.replace(/[.[].*$/su, '')

/** What is secret on the page now. */
function scan(): Scan {
  const secrets: Secret[] = []
  const allowed = new Set<string>()
  const note = (element: Field | HTMLSelectElement): void => {
    secrets.push({ element, name: rootOf(element.name), value: element.value })
  }
  for (const region of document.querySelectorAll('[data-kept="never"]')) {
    const fields = [
      ...(isField(region) ? [region] : []),
      ...region.querySelectorAll<Field | HTMLSelectElement>('input, textarea, select'),
    ]
    /* A list or an editor with no name: which field of the form it is cannot be told. */
    if (fields.length === 0) secrets.push({ element: region, name: '', value: '?' })
    for (const field of fields) note(field)
  }
  for (const field of document.querySelectorAll<Field>('input, textarea')) {
    /* The hidden twin of a list holds the id of what is chosen. */
    if (field.type === 'hidden' || field.tabIndex < 0) continue
    if (isSecretField(field)) note(field)
    else if (field.name !== '' && field.closest('[data-kept="always"]') !== null) allowed.add(rootOf(field.name))
  }
  return { secrets, allowed }
}

/* All the forms of a page are written one after another. */
let last: Scan | undefined
function scanned(): Scan {
  if (last === undefined) {
    last = scan()
    queueMicrotask(() => {
      last = undefined
    })
  }
  return last
}

/* Shorter ones are found everywhere. */
const TELLING = 3
function holds(value: unknown, told: string): boolean {
  if (Array.isArray(value)) return value.some((item) => holds(item, told))
  if (isObject(value)) return Object.values(value).some((item) => holds(item, told))
  return (typeof value === 'string' || typeof value === 'number') && String(value) === told
}

/** A field of the state with a name of a secret and something in it; also inside a list or an object. */
function isNamedSecret(key: string, value: unknown, isInner = false): boolean {
  if (Array.isArray(value)) return value.some((item) => isNamedSecret(key, item, isInner))
  if (isObject(value)) return Object.entries(value).some(([name, item]) => isNamedSecret(name, item, true))
  if (value === '' || (typeof value !== 'string' && typeof value !== 'number')) return false
  return !(isInner && ROW_KEY.test(key)) && isSecretWord(spoken(key), typeof value === 'number')
}

/** Names of fields that must not be kept, out of all the fields of a form with what stands and stood in them. */
export function secretKeys(
  fields: readonly (readonly [key: string, ...values: unknown[]])[],
  { never = [], always = [] }: KeepFields,
  /* Where the form stands on the page; without it every secret that is in no other form counts. */
  form?: Element,
): { found: ReadonlySet<string>; isLost: boolean } {
  const { secrets, allowed } = scanned()
  const found = new Set<string>(never)
  const met = new Set<Secret>()
  for (const [key, ...values] of fields) {
    for (const secret of secrets) {
      const isIt =
        secret.name === key || (secret.value.length >= TELLING && values.some((value) => holds(value, secret.value)))
      if (!isIt) continue
      met.add(secret)
      found.add(key)
    }
    if (!allowed.has(key) && values.some((value) => isNamedSecret(key, value))) found.add(key)
  }
  for (const key of always) found.delete(key)
  const isOurs = ({ element }: Secret): boolean =>
    form === undefined ? element.closest('form') === null : form.contains(element)
  return {
    found,
    /* A secret of this form stands on the screen, and which of its fields it is cannot be told: then any may be it. */
    isLost: secrets.some(
      (secret) =>
        secret.value !== '' && !met.has(secret) && ![...always, ...never].includes(secret.name) && isOurs(secret),
    ),
  }
}
