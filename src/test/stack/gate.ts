/* THE GATE AND CENTRIFUGO OF A STAND: with `stack.realtime` its pages get real live messages. One of each for the stand, whoever runs on it. */

import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Where the server of the stand passes `/connection/websocket` on to. */
export const RELAY_KEY = 'REALTIME_STAND_URL'

/** What the kit runs: the rest of a stand whose holder was killed. */
export const isGate = (argv: readonly string[]): boolean =>
  argv.some((arg) => /\/nuxt-stack\/centrifugo-[\d.]+$|\/realtime\/gate\/main\.ts$/u.test(arg))

/** Starts them and answers with the variables of the server. A project that gives a gate of its own keeps it. */
export async function startGate(root: string, env: Readonly<Record<string, string>>): Promise<Record<string, string>> {
  if (!existsSync(join(root, 'server/realtime.ts')) || env.REALTIME_GATE_URL) return {}
  const { startRealtime } = await import('../../realtime/gate/kit.ts')
  const key = crypto.randomUUID()
  const { gate, url } = await startRealtime({ portals: { stand: key } })
  return { REALTIME_GATE_URL: gate, REALTIME_GATE_KEY: key, [RELAY_KEY]: url }
}
