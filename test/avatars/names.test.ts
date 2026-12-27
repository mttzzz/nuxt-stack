import { expect, test } from 'bun:test'

import { initialsOf, TINTS, tintOf } from '../../src/avatars/names.ts'

test.each([
  ['Ковалёва Анна Игоревна', 'КА'],
  ['Анна', 'А'],
  ['john smith', 'JS'],
  ['Анна-Мария Петрова', 'АП'],
  ['  Анна \t  Петрова  ', 'АП'],
  ['🎉 Анна 🌸 Петрова', 'АП'],
  ['Анна 🌸', 'А'],
  ['🔥Иван', 'И'],
  ['ivan.petrov@example.com', 'IP'],
  ['info@example.com', 'I'],
  ['anna_levchenko', 'AL'],
  ['MacBook-Анна (тест)', 'MА'],
  ['Анна Петрова [уволена]', 'АП'],
  ['(тест)', 'Т'],
  ['ООО «Ромашка»', 'ОР'],
  /* «й» typed as two code points stays «Й». */
  ['йод йод'.normalize('NFD'), 'ЙЙ'],
  ['👩‍💻', ''],
  ['+375 29 000-00-00', ''],
  ['', ''],
])('initials of %j are %j', (name, initials) => {
  expect(initialsOf(name)).toBe(initials)
})

/* FNV-1a, 32 bits, over UTF-8 bytes; the expected tints are computed by another implementation. */
test.each([
  ['a', TINTS[4]],
  ['foobar', TINTS[0]],
  ['Анна Петрова', TINTS[7]],
  ['Дмитрий Сидоров', TINTS[4]],
  ['Игорь Орлов', TINTS[0]],
])('the tint of %j', (name, tint) => {
  expect(tintOf(name)).toBe(tint)
})

test('a name keeps its tint whatever its spaces and the composition of its letters', () => {
  const tint = tintOf('Игорь Орлов')
  expect(tintOf('  Игорь    Орлов ')).toBe(tint)
  expect(tintOf('Игорь Орлов'.normalize('NFD'))).toBe(tint)
})

const luminance = (color: string): number => {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(color.slice(at, at + 2), 16) / 255
    return part <= 0.040_45 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!
}

test.each(TINTS)('white letters on %s are readable', (tint) => {
  expect(1.05 / (luminance(tint) + 0.05)).toBeGreaterThanOrEqual(4.5)
})
