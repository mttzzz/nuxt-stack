import { describe, expect, test } from 'bun:test'

import { isLong, arrange, faceOf, isShown, linesIn, moreOf, nounOf, roomOf, saidBy } from '../../src/profile/face.ts'
import type {
  ProfileFact,
  ProfilePerson,
  ProfileRow,
  ProfileSection,
  TelegramRow,
  TextRow,
} from '../../src/profile/types.ts'

const section = (id: string, rows: ProfileRow[], more: Partial<ProfileSection> = {}): ProfileSection => ({
  id,
  title: id,
  icon: 'i-lucide-box',
  rows,
  ...more,
})
const save = () => Promise.resolve()
const text = (id: string, value: string, more: Partial<TextRow> = {}): TextRow => ({
  id,
  kind: 'text',
  label: id,
  value,
  save,
  ...more,
})
const telegram = (state: TelegramRow['state']): TelegramRow => ({
  id: 'telegram',
  kind: 'telegram',
  label: 'Telegram',
  state,
  bot: 'example_bot',
  invite: () => Promise.resolve({ url: 'https://t.me/example_bot', expiresAt: '2027-01-01T00:00:00Z' }),
  refresh: save,
})
const toggle = (id: string, on = true, quick = false): ProfileRow => ({
  id,
  kind: 'switch',
  label: id,
  on,
  quick,
  save,
})
const list = (id: string, count: number): ProfileRow => ({
  id,
  kind: 'list',
  label: id,
  nouns: ['устройство', 'устройства', 'устройств'],
  items: Array.from({ length: count }, (_, at) => ({ id: `${at}`, label: `item ${at}` })),
})
const person: ProfilePerson = {
  name: 'Анна Ковалёва',
  email: 'anna@example.com',
  words: ['Администратор'],
  facts: [text('salon', 'Центральный')],
}
const isSaid = saidBy(person)

describe('what a section says', () => {
  test('a section whose rows are all empty chips is absent, one loading, failed or summed up stands', () => {
    const chips: ProfileRow = { id: 'pinned', kind: 'chips', label: 'Закреплённые', items: [] }
    expect(isShown(section('a', [chips]))).toBe(false)
    expect(isShown(section('a', []))).toBe(false)
    expect(isShown(section('a', [chips], { isLoading: true }))).toBe(true)
    expect(isShown(section('a', [], { failure: { text: 'Не вышло', retry: save } }))).toBe(true)
    expect(isShown(section('a', [], { summary: { value: '3' } }))).toBe(true)
  })

  test('an empty needed text and a silent messenger ask for attention, what is broken before what is offered', () => {
    const needed = text('Телефон', '', { needed: 'Покупателю некуда позвонить', empty: 'Не указан' })
    expect(faceOf(section('a', [needed]), isSaid).attention).toMatchObject({
      tone: 'warn',
      title: 'Телефон не указан',
      text: 'Покупателю некуда позвонить',
    })
    expect(faceOf(section('a', [text('Телефон', '+375', { needed: 'x' })]), isSaid).attention).toBeUndefined()
    expect(faceOf(section('a', [telegram('on')]), isSaid).attention).toBeUndefined()
    expect(faceOf(section('a', [telegram('off'), needed]), isSaid).attention?.row).toBe(needed)
    expect(faceOf(section('a', [telegram('blocked')]), isSaid).attention?.tone).toBe('warn')
  })

  test('nothing the head says is repeated on a tile', () => {
    const face = faceOf(
      section('a', [text('name', 'Анна Ковалёва'), text('salon2', 'Центральный'), text('b', 'Своё')]),
      isSaid,
    )
    expect(face.statements.map(({ id }) => id)).toEqual(['b'])
  })

  test('a drawn thing leaves room for one value, a summary for none', () => {
    const rows = [list('devices', 3), text('a', 'один'), text('b', 'два')]
    expect(faceOf(section('a', rows), isSaid)).toMatchObject({ amount: '3 устройства', statements: [{ id: 'a' }] })
    expect(faceOf(section('a', rows, { summary: { value: '1' } }), isSaid)).toMatchObject({
      main: undefined,
      statements: [],
    })
  })

  test('two quick rows at most, never the drawn one', () => {
    const rows = [telegram('on'), toggle('a', true, true), toggle('b', true, true), toggle('c', true, true)]
    const face = faceOf(section('a', [{ ...rows[0]!, quick: true }, ...rows.slice(1)]), isSaid)
    expect(face.quick.map(({ id }) => id)).toEqual(['a', 'b'])
    expect(face.main?.id).toBe('telegram')
  })

  test('a section with nothing to draw says what is inside', () => {
    expect(faceOf(section('a', [toggle('a'), toggle('b', false)]), isSaid).note).toBe('Включено 1 из 2')
    expect(faceOf(section('a', [{ id: 'x', kind: 'own', label: 'Блок' }], { hint: 'О чём это' }), isSaid).note).toBe(
      'О чём это',
    )
  })

  test('Russian plurals', () => {
    const nouns = ['устройство', 'устройства', 'устройств'] as const
    expect([1, 2, 5, 11, 21].map((count) => nounOf(nouns, count))).toEqual([
      'устройство',
      'устройства',
      'устройств',
      'устройств',
      'устройство',
    ])
  })
})

describe('what a tile with room to spare adds', () => {
  const linesOf = (of: ProfileSection): string[] =>
    moreOf(of, faceOf(of, isSaid), isSaid).map(({ label, value }) => `${label}: ${value}`)

  test('the other things of its list by name, then the values that are not on it already', () => {
    const devices: ProfileRow = {
      id: 'devices',
      kind: 'list',
      label: 'Устройства',
      nouns: ['устройство', 'устройства', 'устройств'],
      items: [
        { id: 'a', label: 'Safari', detail: 'вчера' },
        { id: 'b', label: 'Edge', isThis: true },
        { id: 'c', label: 'Chrome', detail: 'в мае' },
      ],
    }
    expect(
      linesOf(section('s', [devices, text('place', 'Дом'), text('second', 'Двор'), toggle('sound', false)])),
    ).toEqual(['Safari: вчера', 'Chrome: в мае', 'second: Двор', 'sound: Выключено'])
  })

  test('the chips that did not fit, and nothing the head or the summary says', () => {
    const chips: ProfileRow = {
      id: 'chips',
      kind: 'chips',
      label: 'Салоны',
      items: ['А', 'Б', 'В', 'Г', 'Д'].map((label) => ({ id: label, label })),
    }
    expect(linesOf(section('s', [chips, text('salon', 'Центральный')]))).toEqual(['Салоны, ещё: Г, Д'])
    const money = section('m', [text('balance', '37 BYN'), text('until', 'до мая')], { summary: { value: '37' } })
    expect(linesOf(money)).toEqual(['until: до мая'])
  })

  test('as many lines as fit whole', () => {
    for (const lines of [1, 2, 5]) expect(linesIn(roomOf(lines))).toBe(lines)
    expect([linesIn(0), linesIn(roomOf(1) - 1), roomOf(0)]).toEqual([0, 0, 0])
  })
})

describe('the order', () => {
  const rich = section('money', [text('a', 'x')], {
    summary: { value: '37', progress: { part: 0.5, label: 'Половина' } },
  })
  const plain = section('plain', [text('b', 'x'), text('c', 'x'), text('d', 'x')])
  const quiet = section('quiet', [{ id: 'password', kind: 'password', label: 'Пароль', save }])
  const call = section('call', [telegram('off')])

  test('what asks comes first, then rich summaries, then the rest, more rows first', () => {
    const order = arrange(person, [plain, quiet, rich, call]).map(({ id }) => id)
    expect(order).toEqual(['call', 'money', 'plain', 'quiet'])
  })

  test('only the first may be the hero, and only if it asks or sums up richly', () => {
    expect(arrange(person, [rich, call]).map(({ weight }) => weight)).toEqual(['hero', 'ordinary'])
    const devices = section('devices', [list('devices', 2)])
    expect(arrange(person, [devices, quiet]).map(({ weight }) => weight)).toEqual(['ordinary', 'quiet'])
  })

  test('the main one of the portal is first and large, whatever asks beside it', () => {
    const named = arrange(person, [call, plain, { ...quiet, isMain: true }, rich])
    expect(named.map(({ id, weight }) => [id, weight])).toEqual([
      ['quiet', 'hero'],
      ['call', 'ordinary'],
      ['money', 'ordinary'],
      ['plain', 'quiet'],
    ])
    expect(named.map(({ isAsking }) => isAsking)).toEqual([false, true, false, false])
  })

  test('a section that is coming is not quiet', () => {
    expect(arrange(person, [{ ...quiet, isLoading: true }])[0]?.weight).toBe('ordinary')
  })
})

test('a fact with a sign after its words takes the whole line of a narrow head sooner', () => {
  const words = 'k'.repeat(20)
  const link = (value: string): ProfileFact => ({ id: 'site', kind: 'link', label: 'site', to: '/', value })
  expect(isLong(text('phone', words), false)).toBe(true)
  expect(isLong(link(words), false)).toBe(true)
  /* Nothing is changed on a visit, nor where it is locked: no pencil. */
  expect(isLong(text('phone', words), true)).toBe(false)
  expect(isLong(text('phone', words, { locked: 'why' }), false)).toBe(false)
  expect(isLong(text('phone', 'k'.repeat(23), { locked: 'why' }), false)).toBe(true)
  expect(isLong(link('k'.repeat(18)), false)).toBe(false)
})
