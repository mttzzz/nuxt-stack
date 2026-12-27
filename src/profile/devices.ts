/* THE DEVICES OF A PERSON AS ONE ROW of the profile, from what `createSessions().list` answers: words for each, and equal ones folded into
   one, so that twenty sign-ins of one browser are one line. */

import { type Device, describeDevice, type DeviceKind } from '../sessions/device.ts'
import { plural } from '../voice/amounts.ts'
import { dayOf, pillWords, timeWords } from '../voice/dates.ts'
import { GlobeIcon, MonitorIcon, PhoneIcon, TabletIcon } from './rows/icons.ts'
import type { ListItem, ListRow, ProfileIcon } from './types.ts'

/** A row of `createSessions().list` as it comes to the browser. */
export interface DeviceSession {
  id: string
  current: boolean
  userAgent?: string | null | undefined
  /** The project's own column with `Sec-CH-UA-Platform-Version`, if it keeps one. */
  platformVersion?: string | null | undefined
  createdAt: string | Date
  /** When the session was last prolonged: Better Auth writes it once per `session.updateAge`. */
  updatedAt?: string | Date | null | undefined
  /** An administrator's «sign in as», listed only with `showImpersonated`. */
  impersonatedBy?: string | null | undefined
}

export interface DevicesOptions {
  sessions: readonly DeviceSession[]
  /** Ends one session; the project refreshes its list inside. */
  end: (id: string) => Promise<unknown>
  /** Ends all but the current one. */
  endOthers: () => Promise<unknown>
  now?: Date | undefined
}

const ICONS: Record<DeviceKind, ProfileIcon> = {
  desktop: MonitorIcon,
  mobile: PhoneIcon,
  tablet: TabletIcon,
  unknown: GlobeIcon,
}

/* Without versions: they change with every update, and the same browser would stand twice. */
function nameOf({ browser, os }: Device): string {
  const named = browser?.replace(/ [\d.]+$/u, '')
  const system = os?.startsWith('iOS') ? 'iPhone' : os?.startsWith('iPadOS') ? 'iPad' : os?.split(' ')[0]
  if (named !== undefined && system !== undefined) return `${named} на ${system}`
  return named ?? system ?? 'Неизвестное устройство'
}

const usedAt = ({ updatedAt, createdAt }: DeviceSession): Date => new Date(updatedAt ?? createdAt)

function whenWords(at: Date, now: Date): string {
  const day = dayOf(at)
  return day === dayOf(now) ? `Сегодня в ${timeWords(at.toISOString())}` : pillWords(day, now)
}

export function devicesRow({ sessions, end, endOthers, now = new Date() }: DevicesOptions): ListRow {
  const current: ListItem[] = []
  const groups = new Map<string, { device: Device; isVisit: boolean; sessions: DeviceSession[] }>()
  for (const session of sessions.toSorted((a, b) => usedAt(b).getTime() - usedAt(a).getTime())) {
    const device = describeDevice(session.userAgent, session.platformVersion)
    if (session.current) {
      current.push({
        id: session.id,
        label: nameOf(device),
        detail: 'Сейчас',
        icon: ICONS[device.kind],
        badge: 'это устройство',
        isThis: true,
      })
      continue
    }
    const isVisit = typeof session.impersonatedBy === 'string'
    /* A visitor's sign-in never stands in one line with the person's own. */
    const key = `${isVisit ? 'visit' : 'own'} ${device.kind} ${nameOf(device)}`
    const group = groups.get(key)
    if (group) group.sessions.push(session)
    else groups.set(key, { device, isVisit, sessions: [session] })
  }

  const others = Array.from(groups, ([key, { device, isVisit, sessions: equal }]): ListItem => {
    const count = equal.length
    const label = nameOf(device)
    const when = whenWords(usedAt(equal[0]!), now)
    return {
      /* The key, not a session's id: the line stays itself while its sessions are ended one after another. */
      id: key,
      label: count === 1 ? label : `${label} · ${count} ${plural(count, ['вход', 'входа', 'входов'])}`,
      detail: isVisit ? `Вход администратора · ${when}` : when,
      icon: ICONS[device.kind],
      /* One after another: a long list must not arrive at the server at once. */
      end: async () => {
        // oxlint-disable-next-line no-await-in-loop -- in order
        for (const { id } of equal) await end(id)
      },
    }
  })

  return {
    kind: 'list',
    id: 'devices',
    label: 'Устройства',
    nouns: ['устройство', 'устройства', 'устройств'],
    items: [...current, ...others],
    end: 'Выйти',
    others: {
      label: 'Выйти на других устройствах',
      question: { title: 'Выйти на других устройствах?', text: 'Там придётся войти заново.', yes: 'Выйти' },
      end: endOthers,
    },
  }
}
