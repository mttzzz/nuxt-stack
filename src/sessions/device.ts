/* ЧТО ЗА УСТРОЙСТВО — по строке User-Agent, для списка сессий; на сервере и в браузере. Каждый браузер выдаёт себя и за тех, кто был до
   него, поэтому порядок проверок — часть разбора. */

export type DeviceKind = 'desktop' | 'mobile' | 'tablet' | 'unknown'

export interface Device {
  /** «Chrome 120», у встроенного в приложение — «Instagram»; `null` — не узнали. */
  browser: string | null
  /** «Windows 11», «iOS 17.4»; `null` — не узнали. */
  os: string | null
  kind: DeviceKind
}

/* Edge — только со слэшем: «motorola edge 30» в модели телефона не он. Chrome без `\b`: безголовый пишется `HeadlessChrome/`. */
const BROWSERS: ReadonlyArray<readonly [name: string, pattern: RegExp]> = [
  ['Edge', /\b(?:Edge|Edg|EdgA|EdgiOS)\/(?<version>[\d.]+)/u],
  ['Opera', /\b(?:OPR|OPT|OPiOS|Opera)\/(?<version>[\d.]+)/u],
  ['Yandex Browser', /\bYaBrowser\/(?<version>[\d.]+)/u],
  ['Samsung Internet', /\bSamsungBrowser\/(?<version>[\d.]+)/u],
  ['Firefox', /\b(?:Firefox|FxiOS)\/(?<version>[\d.]+)/u],
  ['Chrome', /(?:Chrome|CriOS|Chromium)\/(?<version>[\d.]+)/u],
  ['Safari', /\bVersion\/(?<version>[\d.]+).*\bSafari\//u],
]

/* Встроенные браузеры приложений: человек помнит приложение, а не версию. Раньше остальных: на Android в строке есть и `Chrome/`. */
const APPS: ReadonlyArray<readonly [name: string, pattern: RegExp]> = [
  ['Instagram', /\bInstagram \d/u],
  ['Facebook', /\b(?:FBAN|FB_IAB)\/FB/u],
  ['Google', /\bGSA\//u],
]

const trimZeros = (version: string): string => version.replace(/(?:\.0)+$/u, '')

function browserOf(ua: string): string | null {
  for (const [name, pattern] of APPS) if (pattern.test(ua)) return name
  for (const [name, pattern] of BROWSERS) {
    const version = pattern.exec(ua)?.groups?.version
    if (version !== undefined) return `${name} ${trimZeros(version)}`
  }
  return null
}

/* Версии в самой строке настольные браузеры и Android заморозили: «Windows NT 10.0» у одиннадцатой, «Mac OS X 10_15_7» у любого Mac,
   «Android 10; K» у любого телефона. Настоящую Chromium присылает подсказкой, а без неё версию не называем. */
function osOf(ua: string, hint: string): string | null {
  const major = Number.parseInt(hint, 10)
  /* iPhone раньше macOS: в его строке есть «like Mac OS X». */
  if (/iPhone|iPad|iPod/u.test(ua)) {
    const name = ua.includes('iPad') ? 'iPadOS' : 'iOS'
    /* Safari версию системы заморозил, а свою называет верно; Edge — наоборот: в `Version/` только старшая. Верна большая. */
    const system = / OS (?<version>[\d_]+)/u.exec(ua)?.groups?.version?.replaceAll('_', '.') ?? ''
    const safari = /\bVersion\/(?<version>[\d.]+)/u.exec(ua)?.groups?.version ?? ''
    const version = safari.localeCompare(system, 'en', { numeric: true }) > 0 ? safari : system
    return version === '' ? name : `${name} ${trimZeros(version)}`
  }
  if (ua.includes('Windows')) {
    if (major >= 13) return 'Windows 11'
    return major > 0 ? 'Windows 10' : 'Windows'
  }
  if (/Macintosh|Mac OS X/u.test(ua)) return major >= 11 ? `macOS ${String(major)}` : 'macOS'
  if (ua.includes('Android')) {
    const frozen = ua.includes('Android 10; K)')
    const version = major > 0 ? hint : frozen ? undefined : /Android (?<version>[\d.]+)/u.exec(ua)?.groups?.version
    return version === undefined ? 'Android' : `Android ${trimZeros(version)}`
  }
  if (ua.includes('CrOS')) return 'ChromeOS'
  return /Linux|X11/u.test(ua) ? 'Linux' : null
}

function kindOf(ua: string): DeviceKind {
  if (/iPad|Tablet/u.test(ua) || (ua.includes('Android') && !ua.includes('Mobile'))) return 'tablet'
  if (/Mobile|iPhone|iPod/u.test(ua)) return 'mobile'
  return /Windows|Macintosh|CrOS|Linux|X11/u.test(ua) ? 'desktop' : 'unknown'
}

/**
 * `platformVersion` — заголовок `Sec-CH-UA-Platform-Version` того запроса, что создал сессию, как есть или без кавычек. Без него
 * Windows 10 не отличить от 11.
 */
export function describeDevice(userAgent: string | null | undefined, platformVersion?: string | null): Device {
  const ua = userAgent ?? ''
  const hint = platformVersion?.replaceAll('"', '').trim() ?? ''
  return { browser: browserOf(ua), os: osOf(ua, hint), kind: kindOf(ua) }
}
