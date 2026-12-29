/* TYPES: a field must accept what was typed, or say that it will not. */
import { setTimeout as delay } from 'node:timers/promises'

import { openRow } from '../addresses.ts'
import type { Finding, Spot } from '../browser/api.ts'
import { until } from '../wait.ts'
import type { InspectWindow } from '../window.ts'
import { at } from './finding.ts'

const MAX_FIELDS = 8
const NUMBERS =
  'input[role="spinbutton"],input[type="number"],input[inputmode="decimal"],input[inputmode="numeric"]:not([autocomplete="one-time-code"])'
const TEXTS = 'textarea,input:not([type]),input[type="text"],input[type="search"]'
const YEARS = '[data-reka-date-field-segment="year"],[data-segment="year"]'

/** Types in place of what is in the field. */
export async function retype(window: InspectWindow, field: Spot, text: string): Promise<void> {
  await window.click(field)
  await window.press('ControlOrMeta+a')
  await window.press('Backspace')
  await window.type(text)
}

/* `12,50`, `12.50`, `1 250,00 BYN`. */
function numberOf(text: string): number | undefined {
  const digits = text.replaceAll(/[^\d.,-]/gu, '').replace(',', '.')
  return digits === '' ? undefined : Number(digits)
}

/** `inside` is the selector of the window to look for fields in. */
export async function numbers(window: InspectWindow, inside = ''): Promise<Finding[]> {
  const found: Finding[] = []
  const selector = `${inside} :is(${NUMBERS})`
  for (let index = 0; index < MAX_FIELDS; index += 1) {
    const spot = (): Promise<Spot | undefined> => window.call('spot', selector, index)
    const field = await spot()
    if (!field) break
    if (field.isReadOnly) continue
    for (const typed of ['12.50', '12,50']) {
      await retype(window, field, typed)
      await window.press('Tab')
      await delay(250)
      const after = await spot()
      const got = after && numberOf(after.value)
      if (got === undefined || got === 12.5 || after!.isInvalid) continue
      found.push(at('число подменили', field, `набрано ${typed}, в поле ${after!.value}, ошибки нет`))
    }

    await retype(window, field, '7')
    await window.press('Tab')
    const { x, y, value: before } = (await spot()) ?? field
    await window.click({ x, y })
    await window.page.mouse.wheel(0, 200)
    await delay(150)
    const scrolled = (await spot())?.value
    if (scrolled !== before) found.push(at('колесо меняет число', field, `${before} → ${scrolled}`))

    await window.click((await spot()) ?? field)
    await window.press('Home')
    await window.press('End')
    await delay(100)
    const jumped = (await spot())?.value
    if (jumped !== scrolled) found.push(at('Home и End меняют число', field, `${scrolled} → ${jumped}`))
  }
  return found
}

/** A year is typed digit by digit: 2028 stays 2028, and an extra digit does not turn it into 0007.
 * Judged after focus has left the field: until then it may show what was typed. */
export async function years(window: InspectWindow, inside = ''): Promise<Finding[]> {
  const found: Finding[] = []
  const selector = `${inside} :is(${YEARS})`
  for (let index = 0; index < 3; index += 1) {
    for (const typed of ['2028', '20277']) {
      const field = await window.call('spot', selector, index)
      if (!field) return found
      await window.click(field)
      await window.type(typed)
      /* Tab may stop inside the same field, on its calendar button, and a date is settled when the field is left. */
      await window.call('leave')
      await delay(150)
      const after = await window.call('spot', selector, index)
      if (!after || !/\d/u.test(after.text) || after.text === typed.slice(0, 4) || after.isInvalid) continue
      found.push(at('год подменили', field, `набрано ${typed}, в поле ${after.text}`))
    }
  }
  return found
}

/* Typed input must not silently vanish. Numbers and codes are checked separately,
   masks against the characters the field promised to accept. */
async function texts(window: InspectWindow): Promise<Finding[]> {
  const found: Finding[] = []
  const typed = 'QQ98аб12.5'
  for (let index = 0; index < MAX_FIELDS; index += 1) {
    const field = await window.call('spot', TEXTS, index)
    if (!field) break
    const { role, isReadOnly, inputMode, maxLength } = field
    if (role === 'combobox' || isReadOnly || ['numeric', 'decimal'].includes(inputMode)) continue
    if (maxLength > 0 && maxLength < typed.length) continue
    await retype(window, field, typed)
    await delay(200)
    const after = await window.call('spot', TEXTS, index)
    if (!after) break
    const kept = after.value.replaceAll(/\s/gu, '').toLowerCase()
    const isLost = typed
      .toLowerCase()
      .split('')
      .some((sign) => !kept.includes(sign))
    if (isLost && !after.isInvalid) {
      found.push(at('поле молча выбросило набранное', field, `набрано ${typed}, осталось ${after.value}`))
    }
    await retype(window, field, '')
  }
  return found
}

/** Every field of the page. */
export async function input(window: InspectWindow): Promise<Finding[] | undefined> {
  if ((await window.call('names', `${NUMBERS},${TEXTS},${YEARS}`)).length === 0) return undefined
  return [...(await numbers(window)), ...(await texts(window)), ...(await years(window))]
}

const SEARCH = 'input:is([type="search"],[placeholder*="оиск"],[placeholder*="айти"],[placeholder*="скать"])'
const ROWS = 'tbody tr:has(td + td)'
const LONG_QUERY = 'очень длинный запрос, который не помещается в поле поиска'
/** Nobody has anything like this. */
const NONSENSE = 'щъ7ы'

/* Typed, opened a card, came back with «Back»: an empty field is a loss. No row for the word, or no card behind it, and nothing is said. */
async function lostBehindCard(window: InspectWindow, word: string): Promise<Finding[]> {
  const field = await window.call('spot', SEARCH, 0)
  if (!field) return []
  await retype(window, field, word)
  await window.press('Enter')
  await delay(500)
  await until(window.isQuiet, 2_000)
  if (!(await openRow(window, window.page.locator(ROWS))).isOpened) return []
  await window.ready()
  await window.page.goBack({ waitUntil: 'commit' })
  await window.ready()
  const back = await window.call('spot', SEARCH, 0)
  return back?.value === '' ? [at('«Назад» потерял поиск', field, `было ${word}, после карточки поле пустое`)] : []
}

/** The clear cross does not overlap a long query, nonsense finds nothing, typed input is not erased,
 * «Назад» restores both the field and the list. */
export async function search(window: InspectWindow): Promise<Finding[] | undefined> {
  const field = await window.call('spot', SEARCH, 0)
  if (!field) return undefined
  const found: Finding[] = []
  const countRows = async (): Promise<number> => (await window.call('names', ROWS)).length
  const [rows, start] = [await countRows(), window.path()]
  /* A word of the list, to search for before going to a card. */
  const word = /\p{L}{3,}/u.exec((await window.call('names', ROWS))[0]?.name ?? '')?.[0]

  await retype(window, field, LONG_QUERY)
  /* A field may take the query only on Enter, and show its cross only then. */
  await window.press('Enter')
  await delay(500)
  await until(window.isQuiet, 2_000)
  for (const finding of await window.call('measure', 'layout')) {
    if (finding.rule !== 'значок на тексте' || finding.kind !== field.kind) continue
    found.push({ ...finding, what: `длинный запрос: ${finding.what}` })
  }

  await retype(window, field, NONSENSE)
  /* The search is delayed, and it may be the response that erases the typed input. */
  await delay(500)
  await until(window.isQuiet, 2_000)
  const isEmpty = async (): Promise<boolean> => (await countRows()) === 0
  /* Searches while you type, or on Enter. */
  if (!(await until(isEmpty, 2_000))) {
    await window.press('Enter')
    await until(isEmpty, 2_000)
  }
  const left = await countRows()
  const typed = await window.call('spot', SEARCH, 0)
  if (typed && typed.value !== NONSENSE) {
    found.push(at('набранное в поиске стёрто', field, `набрано ${NONSENSE}, в поле «${typed.value}»`))
  }
  if (rows > 0 && left > 0)
    found.push(at('поиск не ищет', field, `на «${NONSENSE}» осталось строк: ${left} из ${rows}`))

  const searched = window.path()
  /* Not in the address: whether a person loses it shows only on the way to a card and back. */
  if (searched === start) return word === undefined ? found : [...found, ...(await lostBehindCard(window, word))]
  /* There is nowhere to leave the home page for, and a home page that turns the person away is no other page. */
  if (start.split('?')[0] === '/' || !(await window.call('push', '/'))) return found
  await window.ready()
  await window.page.goBack({ waitUntil: 'commit' })
  await window.ready()
  const back = await window.call('spot', SEARCH, 0)
  const isInAddress = decodeURIComponent(window.path()).includes(NONSENSE)
  const rowsBack = await countRows()
  if (back && (isInAddress !== (back.value === NONSENSE) || (isInAddress && left === 0 && rowsBack > 0))) {
    const what = `в адресе ${decodeURIComponent(window.path())}, в поле «${back.value}», строк ${rowsBack}`
    found.push(at('«Назад»: адрес и поиск разошлись', field, what))
  } else if (!isInAddress && window.path() !== searched) {
    found.push(at('«Назад» потерял поиск', field, `было ${decodeURIComponent(searched)}`))
  }
  return found
}
