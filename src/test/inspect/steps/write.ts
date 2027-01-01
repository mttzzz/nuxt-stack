/* FILLS IN AND SUBMITS, AND THE SERVER REFUSES. No write reaches it, so anything can be clicked. */
import { setTimeout as delay } from 'node:timers/promises'

import type { Finding, Spot } from '../browser/api.ts'
import { until } from '../wait.ts'
import { type InspectWindow, isAt } from '../window.ts'
import { wordsOf } from '../words.ts'
import { TECHNICAL } from './failures.ts'
import { at } from './finding.ts'
import { numbers, retype, years } from './input.ts'
import { atWidths } from './look.ts'

const MAX_FIELDS = 14
const MAX_PICKS = 8
const MAX_BUTTONS = 14

const FIELDS =
  'textarea:not([readonly]),input:not([type="hidden"],[type="checkbox"],[type="radio"],[type="file"],[type="search"],[readonly])'
const OPTION = '[role="option"]:not([aria-disabled="true"],[data-disabled])'
export const DIALOG = ':is([role="dialog"],[role="alertdialog"])'
export const SEND =
  '^(?:сохран|созда|добав|отправ|примен|подтверд|войти|получить|приглас|обнов|запис|удал|заверш|закры|провер' +
  '|save|create|add|send|submit|apply|confirm|sign in|log in|get|invite|update|delete|remove|finish|complete|close|check' +
  '|guard|crear|agreg|añad|envi|aplic|confirm|inici|entr|obten|invit|actualiz|elimin|borr|termin|finaliz|cerr|verific)'
/* Dialogs are also opened with words like these. */
export const OPENS =
  /удал|заверш|закры|добав|созда|приглас|delet|remov|finish|complet|clos|\badd|creat|invit|crear|elimin|borr|termin|finaliz|cerr|agreg|añad/iu

function valueFor({ role, type, inputMode, name }: Spot): string {
  if (role === 'spinbutton' || type === 'number' || /numeric|decimal/u.test(inputMode)) return '7'
  if (type === 'email' || /почт|e-?mail|correo/iu.test(name)) return 'check@example.com'
  if (type === 'tel' || /телефон|phone|teléfono/iu.test(name)) return '+375291234567'
  if (type === 'url' || /ссылк|адрес сайт|url|link|enlace/iu.test(name)) return 'https://example.com/'
  return 'Проверка осмотра'
}

async function pickFirst(window: InspectWindow, selector: string, index: number): Promise<void> {
  const list = await window.call('spot', selector, index)
  if (!list) return
  await window.click(list)
  const isFilled = async (): Promise<boolean> => (await window.call('names', OPTION)).length > 0
  await until(isFilled, 600)
  const option = await window.call('spot', OPTION, 0)
  if (option) await window.click(option)
  await delay(150)
  if (await isFilled()) await window.press('Escape')
}

interface Typed {
  index: number
  field: Spot
  value: string
}

/** Fills everything that is empty or can be overwritten; returns what was typed, to check it later. */
async function fill(window: InspectWindow, inside: string): Promise<Typed[]> {
  const typed: Typed[] = []
  const fields = `${inside} :is(${FIELDS})`
  for (let index = 0; index < MAX_FIELDS; index += 1) {
    const field = await window.call('spot', fields, index)
    if (!field) break
    if (/date|time|month|week|color|range/u.test(field.type)) continue
    if (field.role === 'combobox') {
      if (!field.value) await pickFirst(window, fields, index)
      continue
    }
    await retype(window, field, valueFor(field))
    await window.press('Tab')
    typed.push({ index, field, value: (await window.call('spot', fields, index))?.value ?? '' })
  }
  const lists = `${inside} button[role="combobox"]`
  for (let index = 0; index < MAX_PICKS; index += 1) {
    const list = await window.call('spot', lists, index)
    if (!list) break
    if (list.isUnset) await pickFirst(window, lists, index)
  }
  return typed
}

/** New words that appear on the screen during the given time. */
async function listen(window: InspectWindow, usual: ReadonlySet<string>, ms: number): Promise<string> {
  const said = new Set<string>()
  const deadline = Date.now() + ms
  do {
    for (const line of await window.call('lines')) if (!usual.has(line)) said.add(line)
    await delay(150)
  } while (Date.now() < deadline)
  return [...said].join(' ')
}

/* Marks «read» and «seen» of the package's own `/voice`: they go by themselves, and their failure is silent on purpose. */
const MARKS = /^POST \/api\/voice\/(?:seen|messages\/read|announcements\/\d+\/shown)$/u

const writesOf = (window: InspectWindow, from: number): string[] =>
  window.asked.slice(from).filter((request) => !/^(?:GET|HEAD|OPTIONS) /u.test(request) && !MARKS.test(request))

/** A write refusal with no words, or with words meant for a developer. */
async function wordsVerdict(
  window: InspectWindow,
  { rule, button, said, request }: { rule: string; button: Spot; said: string; request: string },
): Promise<Finding[]> {
  const technical = TECHNICAL.exec(said)?.[0]
  if (technical !== undefined) return [at(`${rule}: технический текст`, button, technical.slice(0, 60))]
  if ((await wordsOf(window)).failure.test(said)) return []
  return [at(`${rule}: молчит`, button, `${request.slice(0, 60)}; нового на экране: «${said.slice(0, 60)}»`)]
}

/** Fills the form and submits with a double click; `inside`: the dialog's selector, `where`: the button that opened it. */
export async function form(
  window: InspectWindow,
  { inside = '', where = '' }: { inside?: string; where?: string } = {},
): Promise<Finding[] | undefined> {
  const anyButton = `${inside} button`
  const typed = await fill(window, inside)
  const button = await window.call('spot', anyButton, await window.call('submit', anyButton, SEND))
  if (!button) return undefined
  const isDialog = inside !== ''
  const [usual, from, path] = [new Set(await window.call('lines')), window.asked.length, window.path()]
  window.faults = { writes: 'slow' }
  await window.click(button)
  await window.click(button)
  await until(() => writesOf(window, from).length > 0, 500)
  const found: Finding[] = []
  const add = (finding: Finding): void => {
    found.push(where === '' ? finding : { ...finding, where: `${where} → ${finding.where}` })
  }

  if (writesOf(window, from).length === 0) {
    /* The form refused to submit: the messages at the fields must be for a person. */
    const words = new Set(['ошибка не по-русски', 'текст сервера без метки'])
    for (const finding of await window.call('measure', 'open')) if (words.has(finding.rule)) add(finding)
    return found
  }
  let said = await listen(window, usual, 1_500)
  await until(window.isQuiet, 3_000)
  said += ` ${await listen(window, usual, 1_000)}`
  const [request = '', ...more] = writesOf(window, from)
  if (more.includes(request)) add(at('двойной щелчок: два запроса', button, request.slice(0, 70)))
  for (const finding of await wordsVerdict(window, { rule: 'отказ записи', button, said, request })) add(finding)

  if (!isAt(window, path)) {
    add(at('отказ записи: страница ушла', button, `→ ${window.path()}`))
    return found
  }
  if (isDialog && (await window.call('names', inside)).length === 0) {
    if (typed.length > 0) add(at('отказ записи: окно закрылось, набранное пропало', button, request.slice(0, 60)))
    return found
  }
  for (const { index, field, value } of typed) {
    const now = (await window.call('spot', `${inside} :is(${FIELDS})`, index))?.value
    if (!value || now === undefined || now === value) continue
    add(at('отказ записи: набранное стёрто', field, `было «${value}», стало «${now}»`))
  }
  if (await window.call('isBusy', anyButton, button.name)) add(at('отказ записи: кнопка крутится дальше', button))
  return found
}

/** Same form, offline: it must say so, not spin, and not submit by itself when the network returns. */
export async function formOffline(window: InspectWindow): Promise<Finding[] | undefined> {
  await fill(window, '')
  const button = await window.call('spot', 'button', await window.call('submit', 'button', SEND))
  if (!button) return undefined
  const [usual, from] = [new Set(await window.call('lines')), window.asked.length]
  const context = window.page.context()
  window.faults = { writes: 'drop' }
  await context.setOffline(true)
  await window.click(button)
  const said = await listen(window, usual, 2_500)
  const sent = writesOf(window, from)
  window.faults = { writes: 'refuse' }
  await context.setOffline(false)
  await until(() => writesOf(window, from).length > sent.length, 2_500)
  const [late] = writesOf(window, from + sent.length)
  const request = sent[0] ?? late
  if (request === undefined) return []

  const found = await wordsVerdict(window, { rule: 'без сети', button, said, request })
  if (late !== undefined) found.push(at('без сети: запись ушла сама, когда сеть вернулась', button, late.slice(0, 70)))
  if (await window.call('isBusy', 'button', button.name)) found.push(at('без сети: кнопка крутится дальше', button))
  return found
}

/* Lists and menus are opened by their own step; the button that opens a dialog (`UModal`) has `aria-haspopup="dialog"`. */
export const BUTTONS =
  'button:not([aria-haspopup]:not([aria-haspopup="dialog"]),[role="combobox"],[role="tab"],[role="switch"],[role="checkbox"],[type="reset"])'

/** Inspects the open dialog: space, words, colors in both themes, numbers, dates; then submits its form. */
async function inspectDialog(window: InspectWindow, name: string, usual: ReadonlySet<string>): Promise<Finding[]> {
  /* It may load what it shows, and unlike a page it has had no time for that: judged at once, its placeholder stands for ever. */
  if (!(await window.call('isReady'))) await window.ready()
  const found = await window.call('measure', 'open')
  for (const theme of ['light', 'dark'] as const) {
    await window.call('setTheme', theme)
    await window.call('finishAnimations')
    found.push(...(await window.axe(DIALOG)))
  }
  found.push(...(await numbers(window, DIALOG)), ...(await years(window, DIALOG)))
  const own = found
    .filter(({ rule, kind }) => !usual.has(`${rule} | ${kind}`))
    .map((finding) => ({ ...finding, where: `${name} → ${finding.where}` }))
  return [...own, ...((await form(window, { inside: DIALOG, where: name })) ?? [])]
}

/** A window is as wide as the screen lets it be: the hint of its search is whole on a computer and cut on a phone. */
async function hintsInside(window: InspectWindow, name: string): Promise<Finding[]> {
  const size = await window.size()
  const found = await atWidths(window, 'hints')
  await window.page.setViewportSize(size)
  return found.map((finding) => ({ ...finding, where: `${name} → ${finding.where}` }))
}

/** Presses every button. `pressed`: already pressed; menu and header buttons are pressed once per portal. */
export async function buttons(
  window: InspectWindow,
  path: string,
  pressed: Set<string>,
): Promise<Finding[] | undefined> {
  const found: Finding[] = []
  const usual = new Set((await window.call('measure', 'open')).map(({ rule, kind }) => `${rule} | ${kind}`))
  const countDialogs = async (): Promise<number> => (await window.call('names', DIALOG)).length
  let tried = 0
  let isTouched = false
  for (const { name, isShell } of await window.call('names', BUTTONS)) {
    const key = `${isShell ? '' : path} ${name}`
    if (pressed.has(key) || tried === MAX_BUTTONS) continue
    /* The form's own button will be pressed by the form check. */
    if (new RegExp(SEND, 'iu').test(name) && !OPENS.test(name)) continue
    pressed.add(key)
    tried += 1
    window.faults = {}
    if (isTouched) await window.open(path)
    const find = async (): Promise<Spot | undefined> => {
      const index = (await window.call('names', BUTTONS)).findIndex((other) => other.name === name)
      return index === -1 ? undefined : window.call('spot', BUTTONS, index)
    }
    const button = await find()
    if (!button) continue

    const [lines, from, start, opened] = [
      new Set(await window.call('lines')),
      window.asked.length,
      window.path(),
      await countDialogs(),
    ]
    await window.click(button)
    const isAnswered = async (): Promise<boolean> =>
      window.path() !== start || writesOf(window, from).length > 0 || (await countDialogs()) > opened
    isTouched = (await until(isAnswered, 500)) || (await window.call('lines')).some((line) => !lines.has(line))
    if (!isAt(window, start)) continue
    const [request] = writesOf(window, from)
    if (request !== undefined) {
      const said = await listen(window, lines, 2_000)
      found.push(...(await wordsVerdict(window, { rule: 'отказ записи', button, said, request })))
    } else if ((await countDialogs()) > opened) {
      await window.call('finishAnimations')
      const hasHints = (await window.call('names', `${DIALOG} input:placeholder-shown`)).length > 0
      found.push(...(await inspectDialog(window, name, usual)))
      if (!hasHints) continue
      /* Anew: the form has been filled in, and a narrower window may close what has opened. */
      await window.open(path)
      const again = await find()
      if (again) await window.click(again)
      if (again && (await until(async () => (await countDialogs()) > opened, 1_000)))
        found.push(...(await hintsInside(window, name)))
    }
  }
  return tried === 0 ? undefined : found
}
