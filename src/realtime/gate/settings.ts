/* The settings of the gate, only from the environment. A mistake in them stops the start, in words and without the values. */

import { isPortal } from '../protocol.ts'
import { KEPT_MIB_MAX, type Limit } from './limits.ts'

export interface Settings {
  port: number
  /** Address of the server API of Centrifugo, both nodes behind it. */
  centrifugo: string
  apiKey: string
  /** How many nodes there are: fewer in a count, and somebody is missing in it. */
  nodes: number
  tokenSecret: string
  /** Portals and SHA-256 of their keys: one, or two while a key is being changed. */
  keys: ReadonlyMap<string, readonly Buffer[]>
  /** `from>to`: which portal may publish to the circles of which other one. */
  pairs: ReadonlySet<string>
  /** For those to whom the common limits do not fit. */
  limits: ReadonlyMap<string, Partial<Limit>>
  /** Portals that have streams, and how many MiB of Valkey their histories may take. */
  streams: ReadonlyMap<string, number>
}

const KEY = 'GATE_KEY_'
const SECRET_MIN = 32

const list = (value: string | undefined): string[] => (value ?? '').split(/[\s,]+/u).filter(Boolean)

export function readSettings(env: Readonly<Record<string, string | undefined>>): Settings {
  const secret = (name: string): string => {
    const value = env[name]?.trim() ?? ''
    if (value.length < SECRET_MIN) throw new Error(`${name}: нужен секрет не короче ${String(SECRET_MIN)} знаков`)
    return value
  }

  const keys = new Map<string, Buffer[]>()
  const owners = new Map<string, string>()
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith(KEY)) continue
    const portal = name.slice(KEY.length).toLowerCase().replaceAll('_', '-')
    if (!isPortal(portal)) throw new Error(`${name}: так портал назвать нельзя`)
    const own = list(value)
    if (own.length === 0 || own.length > 2) throw new Error(`${name}: нужен один ключ, а на время замены два`)
    for (const hash of own) {
      if (!/^[\da-f]{64}$/u.test(hash)) throw new Error(`${name}: нужен SHA-256 ключа, 64 знака 0-9 и a-f`)
      if (owners.has(hash)) throw new Error(`${name}: такой ключ уже есть у портала ${owners.get(hash)!}`)
      owners.set(hash, portal)
    }
    keys.set(
      portal,
      own.map((hash) => Buffer.from(hash, 'hex')),
    )
  }
  if (keys.size === 0) throw new Error(`нет ни одного портала: ключ каждого задаётся в ${KEY}<ПОРТАЛ>`)

  const pairs = new Set(list(env.GATE_PAIRS))
  for (const pair of pairs) {
    const ends = pair.split('>')
    if (ends.length !== 2 || ends[0] === ends[1] || !ends.every((portal) => keys.has(portal))) {
      throw new Error(`GATE_PAIRS: «${pair}» — нужно «кто>кому», оба портала с ключами`)
    }
  }

  const limits = new Map<string, Partial<Limit>>()
  for (const each of list(env.GATE_LIMITS)) {
    const { portal, name, value } =
      /^(?<portal>[^:]+):(?<name>rate|kept)=(?<value>[1-9]\d{0,5})$/u.exec(each)?.groups ?? {}
    if (portal === undefined || name === undefined || !keys.has(portal)) {
      throw new Error(`GATE_LIMITS: «${each}» — нужно «портал:rate=2000» или «портал:kept=20», портал с ключом`)
    }
    if (name === 'kept' && Number(value) > KEPT_MIB_MAX) {
      throw new Error(`GATE_LIMITS: «${each}» — на все порталы вместе ${String(KEPT_MIB_MAX)} МиБ`)
    }
    limits.set(portal, { ...limits.get(portal), [name]: Number(value) })
  }

  const streams = new Map<string, number>()
  for (const each of list(env.GATE_STREAMS)) {
    const { portal = '', value } = /^(?<portal>[^:]+):(?<value>[1-9]\d{0,3})$/u.exec(each)?.groups ?? {}
    if (!keys.has(portal)) throw new Error(`GATE_STREAMS: «${each}» — нужно «портал:16», портал с ключом и МиБ`)
    streams.set(portal, Number(value))
  }

  const nodes = Number(env.GATE_CENTRIFUGO_NODES ?? 2)
  if (!Number.isInteger(nodes) || nodes < 1) throw new Error('GATE_CENTRIFUGO_NODES: нужно число узлов')
  const centrifugo = env.GATE_CENTRIFUGO_URL ?? ''
  if (!URL.canParse(centrifugo)) throw new Error('GATE_CENTRIFUGO_URL: нужен адрес внутреннего порта Centrifugo')
  const port = Number(env.PORT ?? 3000)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('PORT: нужен номер порта')

  return {
    port,
    centrifugo: new URL(centrifugo).origin,
    apiKey: secret('GATE_CENTRIFUGO_KEY'),
    tokenSecret: secret('GATE_TOKEN_SECRET'),
    nodes,
    keys,
    pairs,
    limits,
    streams,
  }
}
