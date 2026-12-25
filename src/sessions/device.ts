/* WHAT KIND OF DEVICE, judged by the User-Agent string, for the session list; on the server and in the
   browser. Each browser also claims to be all those that came before it, so the order of the checks
   is part of the parsing. */

export type DeviceKind = 'desktop' | 'mobile' | 'tablet' | 'unknown'

export interface Device {
  /** «Chrome 120», for one built into an app: «Instagram»; `null` means not recognized. */
  browser: string | null
  /** «Windows 11», «iOS 17.4»; `null` means not recognized. */
  os: string | null
  kind: DeviceKind
}

/* Edge only with a slash: «motorola edge 30» in a phone model is not Edge. Chrome has no `\b`: headless is written `HeadlessChrome/`. */
const BROWSERS: ReadonlyArray<readonly [name: string, pattern: RegExp]> = [
  ['Edge', /\b(?:Edge|Edg|EdgA|EdgiOS)\/(?<version>[\d.]+)/u],
  ['Opera', /\b(?:OPR|OPT|OPiOS|Opera)\/(?<version>[\d.]+)/u],
  ['Yandex Browser', /\bYaBrowser\/(?<version>[\d.]+)/u],
  ['Samsung Internet', /\bSamsungBrowser\/(?<version>[\d.]+)/u],
  ['Firefox', /\b(?:Firefox|FxiOS)\/(?<version>[\d.]+)/u],
  ['Chrome', /(?:Chrome|CriOS|Chromium)\/(?<version>[\d.]+)/u],
  ['Safari', /\bVersion\/(?<version>[\d.]+).*\bSafari\//u],
]

/* In-app browsers: a person remembers the app, not a version. Before the rest: on Android the string also has `Chrome/`. */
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

/* Desktop browsers and Android froze the versions in the string itself: «Windows NT 10.0» on Windows 11, «Mac OS X 10_15_7» on any Mac,
   «Android 10; K» on any phone. Chromium sends the real one as a hint, and without it we don't name a version. */
function osOf(ua: string, hint: string): string | null {
  const major = Number.parseInt(hint, 10)
  /* iPhone before macOS: its string contains «like Mac OS X». */
  if (/iPhone|iPad|iPod/u.test(ua)) {
    const name = ua.includes('iPad') ? 'iPadOS' : 'iOS'
    /* Safari froze the OS version but reports its own correctly; Edge is the reverse: only the major
       in `Version/`. The larger one is right. */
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
 * `platformVersion` is the `Sec-CH-UA-Platform-Version` header of the request that created the session, as is or without quotes. Without it
 * Windows 10 cannot be told apart from 11.
 */
export function describeDevice(userAgent: string | null | undefined, platformVersion?: string | null): Device {
  const ua = userAgent ?? ''
  const hint = platformVersion?.replaceAll('"', '').trim() ?? ''
  return { browser: browserOf(ua), os: osOf(ua, hint), kind: kindOf(ua) }
}
