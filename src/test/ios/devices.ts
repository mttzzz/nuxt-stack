/* THE DEVICES: which ones a portal is looked at on, and how they are brought up without a window of the simulator. */
import { type Mac, MacError, quoted } from './mac.ts'

/** What the devices of a family have in common; the first name the simulator has is taken. */
export interface Kind {
  id: 'small' | 'notch' | 'newest' | 'mini' | 'big'
  names: readonly RegExp[]
  isPhone: boolean
}

export const KINDS: readonly Kind[] = [
  { id: 'small', names: [/^iPhone SE/u, /^iPhone \d+ mini$/u], isPhone: true },
  { id: 'notch', names: [/^iPhone 1[34] Pro Max$/u, /^iPhone 1[34] Plus$/u, /^iPhone 1[1-4]/u], isPhone: true },
  { id: 'newest', names: [/^iPhone \d+ Pro$/u], isPhone: true },
  { id: 'mini', names: [/^iPad mini/u], isPhone: false },
  { id: 'big', names: [/^iPad Pro 13-inch/u, /^iPad Pro/u], isPhone: false },
]

interface DeviceType {
  name: string
  identifier: string
}
interface Listed {
  runtimes: { identifier: string; version: string; isAvailable: boolean; supportedDeviceTypes: DeviceType[] }[]
  devices: Record<string, { name: string; udid: string; state: string; deviceTypeIdentifier: string }[]>
}

export interface Found {
  kind: Kind
  /** `iPhone SE (3rd generation)` */
  name: string
  type: string
  runtime: string
  /** The version of iOS. */
  version: string
  /** Of a device that is there already: it is not created anew. */
  udid?: string
}

const newestFirst = (a: string, b: string): number => b.localeCompare(a, 'en', { numeric: true })

/** For every family a device of the newest iOS the Mac has: one that is there, or the newest model it can create. */
export function chooseDevices({ runtimes, devices }: Listed, kinds: readonly Kind[] = KINDS): Found[] {
  const [runtime] = runtimes
    .filter(({ isAvailable, identifier }) => isAvailable && identifier.includes('iOS'))
    .toSorted((a, b) => newestFirst(a.version, b.version))
  if (runtime === undefined) throw new MacError('в симуляторе нет ни одной iOS')
  const { identifier, version, supportedDeviceTypes } = runtime
  const present = devices[identifier] ?? []
  return kinds.flatMap((kind) => {
    for (const pattern of kind.names) {
      const types = supportedDeviceTypes
        .filter(({ name }) => pattern.test(name))
        .toSorted((a, b) => newestFirst(a.name, b.name))
      const own = types
        .map((type) => ({ type, device: present.find(({ deviceTypeIdentifier: is }) => is === type.identifier) }))
        .find(({ device }) => device !== undefined)
      const type = own?.type ?? types[0]
      if (type === undefined) continue
      const { udid } = own?.device ?? {}
      return [{ kind, name: type.name, type: type.identifier, runtime: identifier, version, ...(udid && { udid }) }]
    }
    return []
  })
}

export const listDevices = async (mac: Mac): Promise<Listed> =>
  JSON.parse(await mac.run('simctl list -j devices runtimes'))

/** Marks an app that a walk has put on the Home Screen: one that was cut off has left it there. */
const MARK = 'nuxt-stack-inspect'
const CLIPS = 'Library/WebClips'

const removeApps = (udid: string): string =>
  `for mark in "sims/${udid}/data/${CLIPS}"/*/${MARK}; do [ -e "$mark" ] && rm -rf "$(dirname "$mark")"; done`

/** The name of the app that has been added to the Home Screen from this address. */
export async function appFrom(mac: Mac, udid: string, origin: string): Promise<string | undefined> {
  const names = await mac.run(`sleep 1
for clip in "sims/${udid}/data/${CLIPS}"/*.webclip; do
  case "$(plutil -extract URL raw "$clip/Info.plist" 2>/dev/null)" in
    ${origin}/*) touch "$clip/${MARK}"; plutil -extract Title raw "$clip/Info.plist" ;;
  esac
done`)
  return names.split('\n')[0] || undefined
}

const WEB_DRIVER = 'com.facebook.WebDriverAgentRunner.xctrunner'

/* WebDriverAgent answers only from the background. An iPad that shows apps in windows leaves it in front, unless another app is opened. */
const launchDriver = (mac: Mac, udid: string, port: number): Promise<string> =>
  mac.run(
    `SIMCTL_CHILD_USE_PORT=${String(port)} simctl launch --terminate-running-process ${udid} ${WEB_DRIVER} && sleep 2 && simctl launch ${udid} com.apple.mobilesafari`,
    120,
  )

/** Brings the device up with WebDriverAgent on `port` of the Mac; `onCreated` hears of its id before that. */
export async function boot(
  mac: Mac,
  device: Found,
  port: number,
  onCreated: (udid: string) => void = () => {},
): Promise<string> {
  const udid =
    device.udid ?? (await mac.run(`simctl create nuxt-stack-${device.kind.id} ${device.type} ${device.runtime}`))
  onCreated(udid)
  /* The network reads its rules «only over https» when the device starts: a stand of somebody else may have left such a rule here for years,
     and Safari then opens no page at all. The tabs of former walks are dead, and their row takes a tenth of a phone held sideways. */
  await mac.run(
    `simctl shutdown ${udid} 2>/dev/null
find sims/${udid}/data -name HSTS.plist -delete 2>/dev/null
rm -f sims/${udid}/data/Library/Safari/{SafariTabs,BrowserState}.db*
${removeApps(udid)}
simctl boot ${udid} && simctl bootstatus ${udid} -b >/dev/null`,
    400,
  )
  await mac.run(
    `for name in DidShowContinuousPathIntroduction DidShowGestureKeyboardIntroduction; do
  simctl spawn ${udid} defaults write com.apple.keyboard.preferences $name -bool true
done
simctl install ${udid} WebDriverAgentRunner-Runner.app`,
    180,
  )
  await launchDriver(mac, udid, port)
  return udid
}

/* Pictures of the wallpaper: every start of a device draws them anew and leaves the old ones, a dozen gigabytes in some weeks. */
const WALLPAPERS = 'Library/Application Support/PRBPosterExtensionDataStore'

/** Leaves the device off, without our app and what it has stored. */
export const shutDown = (mac: Mac, udid: string): Promise<string> =>
  mac.run(
    `simctl shutdown ${udid}
${removeApps(udid)}
rm -rf "sims/${udid}/data/${WALLPAPERS}"`,
    60,
  )

export const openAddress = (mac: Mac, udid: string, url: string): Promise<string> =>
  mac.run(`simctl openurl ${udid} ${quoted(url)}`)
