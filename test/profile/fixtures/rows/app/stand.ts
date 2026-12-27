/* The portal's side of the rows: its data, and writes the test can make fail (`controls[name].fail`), hang (`hold`, then `release(name)`)
   or watch (`calls`). A write changes the data inside itself, as a portal refreshes inside the call. */
import type { DeviceSession } from '@mttzzz/nuxt-stack/profile/devices'
import { reactive } from 'vue'

export interface Control {
  fail?: string
  hold?: boolean
}

const controls: Record<string, Control> = {}
const calls: unknown[][] = []
const held: Record<string, (() => void)[]> = {}

export function write(name: string, args: unknown[] = [], apply: () => void = () => {}): Promise<void> {
  calls.push([name, ...args])
  return new Promise((resolve, reject) => {
    const settle = () => {
      const fail = controls[name]?.fail
      if (fail === undefined) {
        apply()
        resolve()
      } else reject(new Error(fail))
    }
    if (controls[name]?.hold) (held[name] ??= []).push(settle)
    else setTimeout(settle, 30)
  })
}

const AGENTS = {
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
  chrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
}
const before = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString()
const session = (
  id: string,
  userAgent: string,
  minutes: number,
  extra: Partial<DeviceSession> = {},
): DeviceSession => ({
  id,
  userAgent,
  createdAt: before(minutes + 1),
  updatedAt: before(minutes),
  current: false,
  ...extra,
})
const MEMORY = [
  { id: 'm1', label: 'Замеры' },
  { id: 'm2', label: 'Рекламации' },
]

export const data = reactive({
  phone: '',
  about: 'Дизайнер кухонь, выезжаю на замер по городу и области',
  email: 'anna@example.com',
  browser: 'Не подключён',
  sound: true,
  chat: 'important',
  lang: 'ru',
  changed: 'Изменён 3 месяца назад',
  /** What the portal says of the link it has sent. */
  link: undefined as string | undefined,
  memory: [...MEMORY],
  apps: ['Claude', 'Курсор'],
  telegram: {
    state: 'off' as 'off' | 'on' | 'blocked',
    account: undefined as string | undefined,
    last: undefined as string | undefined,
  },
  sessions: [
    session('now', AGENTS.edge, 0, { current: true }),
    session('phone', AGENTS.iphone, 90),
    ...Array.from({ length: 20 }, (_, at) => session(`w${at}`, AGENTS.chrome, 60 * 24 * 3 + at)),
    session('admin', AGENTS.chrome, 60 * 24 * 5, { impersonatedBy: 'admin' }),
  ],
})

export const stand = {
  controls,
  calls,
  data,
  release: (name: string): void => held[name]?.shift()?.(),
  /** What the next `refresh` finds in Telegram. */
  found: undefined as 'on' | 'blocked' | undefined,
  /** The life of an invite, ms. */
  life: 900_000,
  verdict: { text: 'Отправили вам проверочное сообщение', isOk: true },
  invites: 0,
}
Object.assign(window, { stand })
