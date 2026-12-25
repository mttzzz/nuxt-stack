import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  causesOf,
  type Known,
  type KnownEntry,
  KNOWN_FILE,
  newOf,
  readKnown,
  reportOf,
  type Seen,
  updateKnown,
} from '../../src/test/inspect/findings.ts'
import { pageOf, steady } from '../../src/test/inspect/keys.ts'
import { stretch } from '../../src/test/inspect/stretch.ts'

const seen = (fields: Partial<Seen> = {}): Seen => ({
  rule: 'за краем',
  kind: 'main > button',
  isShared: false,
  where: 'button «Сохранить»',
  what: '10…500 при ширине 390',
  page: '/orders',
  step: 'телефон',
  look: "nuxt-stack inspect --only '/orders'",
  ...fields,
})
const entry = (reason: string, by: KnownEntry['by'] = 'inspect'): KnownEntry => ({ text: '', by, reason })

describe('причины', () => {
  test('сто строк таблицы на двух ширинах — одна причина, и считает она места, а не взгляды', () => {
    const rows = Array.from({ length: 100 }, (_, index) => seen({ where: `button «Заказ ${index}»` }))
    const [cause, ...rest] = causesOf([...rows, ...rows.slice(0, 40).map((row) => ({ ...row, step: 'компьютер' }))])
    expect(rest).toEqual([])
    expect(cause).toMatchObject({
      key: 'за краем | /orders | main > button',
      weight: 100,
      steps: ['телефон', 'компьютер'],
    })
  })

  test('та же разметка на другой странице — другая причина, а названная — одна на все', () => {
    const pages = ['/orders', '/clients']
    expect(causesOf(pages.map((page) => seen({ page }))).map(({ key }) => key)).toEqual([
      'за краем | /clients | main > button',
      'за краем | /orders | main > button',
    ])
    expect(causesOf(pages.map((page) => seen({ page, isShared: true })))).toEqual([
      expect.objectContaining({ key: 'за краем | * | main > button', weight: 2, pages: ['/clients', '/orders'] }),
    ])
  })

  test('ключ не меняется ни от числа страниц, ни от данных', () => {
    const [first] = causesOf([seen()])
    const again = causesOf([seen({ where: 'button «Отмена»', what: '' }), seen({ page: '/clients' })])
    expect(again.map(({ key }) => key)).toContain(first!.key)
  })
})

describe('файл известных находок', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'known-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test('известная — с причиной, для своей страницы или для всех', () => {
    const reasons = (known: Known) => causesOf([seen(), seen({ page: '/clients' })], known).map(({ reason }) => reason)
    expect(reasons({ 'за краем | /orders | main > button': entry('решено') })).toEqual([undefined, 'решено'])
    expect(reasons({ 'за краем | * | main > button': entry('решено') })).toEqual(['решено', 'решено'])
    expect(reasons({ 'за краем | * | main > button': entry(' ') })).toEqual([undefined, undefined])
    expect(reasons({ 'за краем | /clients | main > button': { reason: 'вписано руками' } })).toEqual([
      'вписано руками',
      undefined,
    ])
    expect(reasons({ 'за краем | * | main > button': {} })).toEqual([undefined, undefined])
  })

  test('ушедшую запись называет только полный прогон, и только свою', () => {
    const known = { 'за краем | /gone | a': entry('было'), 'за краем | /gone | b': entry('было', 'e2e') }
    const staleAfter = (isComplete: boolean) =>
      reportOf([seen()], known, { by: 'inspect', pages: 1, failures: [], isComplete }).stale
    expect(staleAfter(true)).toEqual(['за краем | /gone | a'])
    expect(staleAfter(false)).toEqual([])
  })

  test('общий компонент на трёх страницах записывается одной записью, на двух — по странице', () => {
    const pages = ['/a', '/b', '/c'].map((page) => seen({ page }))
    const keysAfter = (found: Seen[]) => {
      updateKnown(found, {}, { by: 'inspect', isComplete: true, root })
      return Object.keys(readKnown(root)!)
    }
    expect(keysAfter(pages)).toEqual(['за краем | * | main > button'])
    expect(keysAfter(pages.slice(0, 2))).toEqual(['за краем | /a | main > button', 'за краем | /b | main > button'])
  })

  test('обновление хранит написанное человеком и убирает ушедшее', () => {
    const known: Known = {
      'за краем | /orders | main > button': { text: 'своими словами', by: 'inspect', reason: 'решено' },
      'за краем | /gone | main > button': entry('было'),
    }
    const found = [seen(), seen({ rule: 'накрыто' })]
    updateKnown(found, known, { by: 'inspect', isComplete: false, root })
    expect(Object.keys(readKnown(root)!)).toContain('за краем | /gone | main > button')
    updateKnown(found, known, { by: 'inspect', isComplete: true, root })
    expect(readKnown(root)).toEqual({
      'за краем | /orders | main > button': known['за краем | /orders | main > button']!,
      'накрыто | /orders | main > button': {
        text: 'накрыто: button «Сохранить» — 10…500 при ширине 390',
        by: 'inspect',
        reason: '',
      },
    })
    expect(newOf(causesOf(found, readKnown(root)))).toHaveLength(1)
  })

  test('нет файла, пустой и битый — три разных случая', async () => {
    expect(readKnown(root)).toBeUndefined()
    await Bun.write(join(root, KNOWN_FILE), '{}')
    expect(readKnown(root)).toEqual({})
    await Bun.write(join(root, KNOWN_FILE), '{ "после слияния": }')
    expect(() => readKnown(root)).toThrow('test/known-findings.json: это не JSON')
  })
})

describe('имена', () => {
  test.each([
    ['/orders/:id()', '/orders/[id]'],
    ['/orders/:id()/edit', '/orders/[id]/edit'],
    ['/docs/:slug(.*)*', '/docs/[...slug]'],
    ['/reports/:year?', '/reports/[[year]]'],
    ['/', '/'],
  ])('маршрут %s — страница %s', (route, page) => {
    expect(pageOf(route)).toBe(page)
  })

  test('числа, даты и id из ключа уходят, слова остаются', () => {
    expect(steady('GET /api/orders/42?from=2026-12-25')).toBe('GET /api/orders/#?from=#-#-#')
    expect(steady('GET /api/files/3f2504e0-4f89-41d3-9a0c-0305e82c3301')).toBe('GET /api/files/#')
    expect(steady('GET /api/orders/clq2x8y7z0001abcd1234efgh/items')).toBe('GET /api/orders/#/items')
  })
})

describe('растянутые ответы', () => {
  const orders = {
    total: 2,
    rows: [
      {
        id: 1,
        client: 'Анна Ковалёва',
        email: 'anna@example.com',
        sum: '90.50',
        at: '2026-12-14T10:00:00Z',
        code: 'A-7',
      },
      { id: 2, client: 'Мария Лис', email: 'maria@example.com', sum: '12.00', at: '2026-12-15T10:00:00Z', code: 'B-8' },
    ],
  }

  test('длинно: длиннее слова, почта и суммы, а id, даты и коды прежние', () => {
    const { rows } = stretch(orders, 'длинно') as typeof orders
    expect(rows[0]).toMatchObject({ id: 1, at: '2026-12-14T10:00:00Z', code: 'A-7', sum: '90500.99' })
    expect(rows[0]!.client.length).toBeGreaterThanOrEqual(48)
    expect(rows[0]!.client).toStartWith('Анна Ковалёва')
    expect(rows[0]!.email).toEndWith('@example.com')
  })

  test('много: шестьдесят строк, и у каждой свой id', () => {
    const { rows } = stretch(orders, 'много') as typeof orders
    expect(rows).toHaveLength(60)
    expect(new Set(rows.map(({ id }) => id)).size).toBe(60)
  })

  test('пусто: ни строк, ни их числа', () => {
    expect(stretch(orders, 'пусто')).toEqual({ total: 0, rows: [] })
  })
})
