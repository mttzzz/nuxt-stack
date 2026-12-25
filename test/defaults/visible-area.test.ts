import { describe, expect, test } from 'bun:test'

import {
  rememberKeyboard,
  type SeenViewport,
  type VisibleArea,
  visibleAreaOf,
} from '../../src/defaults/runtime/visible-area.ts'

/* Numbers taken from a Home Screen app («Домой») on iOS 27.3: iPhone 18 Pro and iPad Pro 13". */
const seen = (width: number, height: number, offsetTop = 0, scale = 1): SeenViewport => ({
  width,
  height,
  offsetTop,
  scale,
})

describe('видимая часть страницы под экранной клавиатурой', () => {
  test.each<[string, SeenViewport, number, VisibleArea | null]>([
    ['iPhone стоя', seen(402, 443, 369), 812, { top: 369, height: 443 }],
    ['iPad стоя', seen(1032, 941, 403), 1344, { top: 403, height: 941 }],
    ['iPad лёжа', seen(1376, 502, 498), 1000, { top: 498, height: 502 }],
    ['внешняя клавиатура: одна полоса подсказок', seen(1376, 931), 1000, { top: 0, height: 931 }],
    ['iPhone лёжа во вкладке: шапка и поле не влезут', seen(874, 44, 280), 330, null],
    ['iPhone лёжа, приложение', seen(874, 154, 164), 402, { top: 164, height: 154 }],
    ['клавиатуры нет', seen(402, 812), 812, null],
    ['не хватает нескольких px — округление', seen(402, 800), 812, null],
    ['человек приблизил страницу щипком', seen(201, 221, 100, 2), 812, null],
  ])('%s', (_name, viewport, pageHeight, area) => {
    expect(visibleAreaOf(viewport, pageHeight)).toEqual(area)
  })
})

describe('повёрнутый iPhone называет закрытой только полоску над клавишами', () => {
  const memory = rememberKeyboard({}, seen(402, 443, 369), 812)

  test('клавиатуру уже видели при этой ширине — берём её высоту, сдвиг — тот, что есть', () => {
    expect(visibleAreaOf(seen(402, 744, 68), 812, memory)).toEqual({ top: 68, height: 443 })
  })

  test.each<[string, SeenViewport, number, number]>([
    ['стоя', seen(402, 744, 68), 812, 369],
    ['лёжа', seen(874, 334, 68), 402, 239],
  ])('не видели, %s — поле всё равно выше настоящего края клавиатуры', (_name, viewport, pageHeight, keyboard) => {
    const area = visibleAreaOf(viewport, pageHeight, {})!
    expect(area.height).toBeLessThanOrEqual(pageHeight - keyboard)
    expect(area.height).toBeGreaterThan(pageHeight - keyboard - 40)
  })

  test('высота названа целиком — она и берётся, память не мешает', () => {
    expect(visibleAreaOf(seen(402, 470, 342), 812, memory)).toEqual({ top: 342, height: 470 })
  })

  test('полоска подсказок в память о клавиатуре не попадает', () => {
    expect(rememberKeyboard(memory, seen(402, 744, 68), 812)).toBe(memory)
  })
})
