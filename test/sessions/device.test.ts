import { describe, expect, test } from 'bun:test'

import { describeDevice } from '../../src/sessions/device.ts'

/* Настоящие строки браузеров: каждая выдаёт себя и за соседей, поэтому здесь те, на которых разбор путается. */

const WEBKIT = 'AppleWebKit/537.36 (KHTML, like Gecko)'
const WINDOWS = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/120.0.0.0 Safari/537.36`
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15'
const PHONE = `Mozilla/5.0 (Linux; Android 10; K) ${WEBKIT} Chrome/120.0.0.0 Mobile Safari/537.36`

const iphone = (os: string, tail: string) =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${tail}`

describe('браузер', () => {
  test.each([
    ['Chrome', WINDOWS, 'Chrome 120'],
    ['Edge, а не Chrome', `${WINDOWS} Edg/121.0.0.0`, 'Edge 121'],
    ['Opera, а не Chrome', `${WINDOWS} OPR/106.0.0.0`, 'Opera 106'],
    [
      'Яндекс',
      `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/122.0.0.0 YaBrowser/24.4.0.0 Safari/537.36`,
      'Yandex Browser 24.4',
    ],
    [
      'Samsung Internet',
      `Mozilla/5.0 (Linux; Android 13; SM-S918B) ${WEBKIT} SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36`,
      'Samsung Internet 23',
    ],
    [
      'телефон Motorola Edge — не браузер Edge',
      `Mozilla/5.0 (Linux; Android 13; motorola edge 30 pro) ${WEBKIT} Chrome/120.0.0.0 Mobile Safari/537.36`,
      'Chrome 120',
    ],
    ['Safari', MAC, 'Safari 17.4'],
    ['Firefox', 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0', 'Firefox 121'],
    ['Chrome на iPhone', iphone('17_4', 'CriOS/123.0.6312.52 Mobile/15E148 Safari/604.1'), 'Chrome 123.0.6312.52'],
    ['Firefox на iPhone', iphone('17_4', 'FxiOS/124.0 Mobile/15E148 Safari/605.1.15'), 'Firefox 124'],
    [
      'Instagram',
      iphone(
        '18_1_1',
        'Mobile/22B91 Instagram 361.0.0.35.82 (iPhone15,3; iOS 18_1_1; ru_RU; ru; scale=3.00; 1179x2556)',
      ),
      'Instagram',
    ],
    [
      'Facebook на iPhone',
      iphone('18_1', 'Mobile/22B83 [FBAN/FBIOS;FBAV/490.0.0.36.102;FBBV/663040379;FBDV/iPhone14,5;FBSV/18.1]'),
      'Facebook',
    ],
    [
      'Facebook на Android, а не Chrome',
      `Mozilla/5.0 (Linux; Android 14; SM-S918B; wv) ${WEBKIT} Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0.0.63.82;]`,
      'Facebook',
    ],
    ['приложение Google', iphone('18_1', 'GSA/343.0.695551749 Mobile/15E148 Safari/604.1'), 'Google'],
    ['неизвестное приложение', iphone('17_4', 'Mobile/15E148'), null],
    ['не браузер', 'curl/8.5.0', null],
  ])('%s', (_name, userAgent, browser) => {
    expect(describeDevice(userAgent).browser).toBe(browser)
  })
})

describe('система и вид', () => {
  test.each([
    ['Windows без подсказки: 10 или 11 неизвестно', WINDOWS, undefined, 'Windows', 'desktop'],
    ['Windows 11 по подсказке', WINDOWS, '"13.0.0"', 'Windows 11', 'desktop'],
    ['Windows 10 по подсказке', WINDOWS, '10.0.0', 'Windows 10', 'desktop'],
    ['Windows 7 и 8 подсказывают ноль', WINDOWS, '"0.0.0"', 'Windows', 'desktop'],
    ['macOS: замороженную 10.15 не называем', MAC, undefined, 'macOS', 'desktop'],
    ['macOS по подсказке', MAC, '"14.4.1"', 'macOS 14', 'desktop'],
    ['iPhone раньше macOS', iphone('17_4', 'Version/17.4 Mobile/15E148 Safari/604.1'), undefined, 'iOS 17.4', 'mobile'],
    [
      'версия iOS — по Safari',
      iphone('18_6', 'Version/26.0 Mobile/15E148 Safari/604.1'),
      undefined,
      'iOS 26',
      'mobile',
    ],
    [
      'Edge на iPhone пишет в Version/ только старшую',
      iphone('26_4_1', 'EdgiOS/158.0.4370.61 Version/26.0 Mobile/15E148 Safari/604.1'),
      undefined,
      'iOS 26.4.1',
      'mobile',
    ],
    [
      'версии сравниваются числами: 9 меньше 18',
      iphone('9_3', 'Version/18.0 Mobile/13E188a Safari/601.1'),
      undefined,
      'iOS 18',
      'mobile',
    ],
    [
      'не Safari на iPhone',
      iphone('17_4_1', 'CriOS/123.0.0.0 Mobile/15E148 Safari/604.1'),
      undefined,
      'iOS 17.4.1',
      'mobile',
    ],
    [
      'iPad — планшет',
      'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
      undefined,
      'iPadOS 17.4',
      'tablet',
    ],
    ['Android: замороженную 10 не называем', PHONE, undefined, 'Android', 'mobile'],
    ['Android по подсказке', PHONE, '"14.0.0"', 'Android 14', 'mobile'],
    [
      'Android без заморозки',
      'Mozilla/5.0 (Android 13; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0',
      undefined,
      'Android 13',
      'mobile',
    ],
    [
      'Android без Mobile — планшет',
      `Mozilla/5.0 (Linux; Android 13; SM-X700) ${WEBKIT} SamsungBrowser/23.0 Chrome/115.0.0.0 Safari/537.36`,
      undefined,
      'Android 13',
      'tablet',
    ],
    [
      'ChromeOS',
      `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${WEBKIT} Chrome/120.0.0.0 Safari/537.36`,
      '"15.0.0"',
      'ChromeOS',
      'desktop',
    ],
    ['Linux', `Mozilla/5.0 (X11; Linux x86_64) ${WEBKIT} Chrome/120.0.0.0 Safari/537.36`, '""', 'Linux', 'desktop'],
  ] as const)('%s', (_name, userAgent, hint, os, kind) => {
    expect(describeDevice(userAgent, hint)).toMatchObject({ os, kind })
  })

  test('без строки — ничего не известно', () => {
    for (const userAgent of [null, undefined, '']) {
      expect(describeDevice(userAgent)).toEqual({ browser: null, os: null, kind: 'unknown' })
    }
  })
})
