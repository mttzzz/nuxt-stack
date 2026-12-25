import { describe, expect, test } from 'bun:test'

import { formatOf } from '../../src/uploads/content.ts'
import { type FileFormat, fileRule, fileTypeOf, IMAGE_FORMATS } from '../../src/uploads/rules.ts'

const KB = 1024
const file = (name: string, type: string, size = KB) => ({ name, type, size })

describe('rule', () => {
  const rule = fileRule({ maxMb: 1, formats: [...IMAGE_FORMATS, 'HEIC'] })

  test('a fit file gets no words, an unfit one gets words with its name', () => {
    expect(rule.check(file('a.png', 'image/png', KB * KB))).toBeUndefined()
    expect(rule.check(file('a.png', 'image/png', KB * KB + 1))).toBe('Файл «a.png» больше 1 МБ')
    expect(rule.check(file('a.png', 'image/png', 0))).toBe('Файл «a.png» пустой')
    expect(rule.check(file('логотип.svg', 'image/svg+xml'))).toBe(
      'Файл «логотип.svg» не подходит: нужен JPG, PNG, WebP, GIF, AVIF или HEIC',
    )
    expect(fileRule({ maxMb: 25, formats: ['PDF'] }).check(file('a.docx', 'application/x'))).toBe(
      'Файл «a.docx» не подходит: нужен PDF',
    )
  })

  test('an iPhone photo fits though Chrome and Firefox do not know its type; the file dialog shows it by extension', () => {
    expect(rule.check(file('IMG_1.HEIC', ''))).toBeUndefined()
    expect(rule.check(file('IMG_1.heif', 'application/octet-stream'))).toBeUndefined()
    expect(rule.accept.split(',')).toEqual(
      expect.arrayContaining(['image/heic', '.heic', '.heif', 'image/jpeg', '.jpeg']),
    )
  })

  test('without formats any non-empty file within the size fits', () => {
    const any = fileRule({ maxMb: 1 })
    expect(any.accept).toBe('')
    expect(any.check(file('a.exe', ''))).toBeUndefined()
    expect(any.check(file('a.exe', '', KB * KB + 1))).toBe('Файл «a.exe» больше 1 МБ')
  })
})

test('the type of a file: what the browser names beats the name, an unknown one comes from the name', () => {
  expect(fileTypeOf(file('a.pdf', ' Image/PNG '))).toBe('image/png')
  expect(fileTypeOf(file('Договор.PDF', ''))).toBe('application/pdf')
  expect(fileTypeOf(file('ролик.mov', 'application/octet-stream'))).toBe('video/quicktime')
  expect(fileTypeOf(file('heic', ''))).toBe('application/octet-stream')
})

/* Starts of real files; one byte is one character. */
const STARTS: [FileFormat, string, string][] = [
  ['JPG', 'JFIF', '\u00FF\u00D8\u00FF\u00E0\u0000\u0010JFIF\u0000'],
  ['JPG', 'from a phone, Exif', '\u00FF\u00D8\u00FF\u00E1\u0012\u0034Exif\u0000'],
  ['PNG', 'PNG', '\u0089PNG\r\n\u001A\n\u0000\u0000\u0000\rIHDR'],
  ['WebP', 'WebP', 'RIFF\u0024\n\n\u0000WEBPVP8 '],
  ['GIF', 'GIF89a', 'GIF89a\u0001\u0000'],
  ['AVIF', 'AVIF', '\u0000\u0000\u0000 ftypavif\u0000\u0000\u0000\u0000avifmif1miafMA1B'],
  ['AVIF', 'AVIF under the common brand', '\u0000\u0000\u0000\u001Cftypmif1\u0000\u0000\u0000\u0000mif1avifmiaf'],
  ['HEIC', 'iPhone', '\u0000\u0000\u0000(ftypheic\u0000\u0000\u0000\u0000mif1MiHBMiHEMiPrmiafheictmap'],
  ['HEIC', 'HEIC under the common brand', '\u0000\u0000\u0000\u0018ftypmif1\u0000\u0000\u0000\u0000mif1heic'],
  ['MP4', 'MP4', '\u0000\u0000\u0000 ftypisom\u0000\u0000\u0002\u0000isomiso2avc1mp41'],
  ['MP4', 'from Android', '\u0000\u0000\u0000\u0018ftypmp42\u0000\u0000\u0000\u0000isommp42'],
  ['MOV', 'iPhone', '\u0000\u0000\u0000\u0014ftypqt  \u0000\u0000\u0000\u0000qt  '],
  ['MOV', 'an old camera', '\u0000\u0000\u0000\bwide\u0000\u0001\u0002\u0003mdat'],
  [
    'WebM',
    'WebM',
    '\u001AE\u00DF\u00A3\u009FB\u0086\u0081\u0001B\u00F7\u0081\u0001B\u00F2\u0081\u0004B\u0082\u0084webm',
  ],
  ['PDF', 'PDF', '%PDF-1.7\n%\u00E2\u00E3\u00CF\u00D3'],
  ['PDF', 'with junk before the header', `${'\u0000'.repeat(1000)}%PDF-1.4`],
]
const ALL = [...new Set(STARTS.map(([format]) => format))]

describe('format by the first bytes', () => {
  test.each(STARTS)('%s: %s matches itself and no other', (format, _name, start) => {
    const bytes = Buffer.from(start, 'latin1')

    expect(formatOf(bytes, ALL)).toBe(format)
    expect(ALL.filter((other) => formatOf(bytes, [other]) !== undefined)).toEqual([format])
  })

  test.each([
    ['a page', '<!doctype html><script>'],
    ['SVG', '<svg xmlns="http://www.w3.org/2000/svg">'],
    ['an archive', 'PK\u0003\u0004\u0014\u0000'],
    ['WAV sound', 'RIFF\u0024\n\n\u0000WAVEfmt '],
    ['Matroska', '\u001AE\u00DF\u00A3\u0001\u0000\u0000\u0000B\u0082\u0088matroska'],
    ['zeros', '\u0000'.repeat(4096)],
    ['PDF not at the start', `${' '.repeat(1100)}%PDF-1.4`],
    ['nothing', ''],
  ])('%s matches none', (_name, start) => {
    expect(formatOf(Buffer.from(start, 'latin1'), ALL)).toBeUndefined()
  })
})
