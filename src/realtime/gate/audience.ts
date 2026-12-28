/* WHO IS THERE. The list of a portal's channels with their connections is taken from Centrifugo as a whole and kept for a
   while: the size of an audience and the presence of a person are read from it. The presence of Centrifugo itself is off, it
   would write to Valkey for every open tab every half a minute. */

import type { Centrifugo } from './centrifugo.ts'

/* The tab spreads its reading by the size and the rate counts deliveries by it: a guess will do. */
const GUESS_MS = 5_000
/* After a quiet hour the count is worth waiting for: the first publication may be the one to everybody. */
const USABLE_MS = 60_000
/* A list of people asked about one after another costs one count. */
const NOW_MS = 1_000

type Counts = ReadonlyMap<string, number>

interface Known {
  counts?: Counts
  at: number
  asking?: Promise<Counts> | undefined
}

export function createAudience(centrifugo: Pick<Centrifugo, 'channels'>) {
  const portals = new Map<string, Known>()

  function knownOf(portal: string): Known {
    let known = portals.get(portal)
    if (known === undefined) portals.set(portal, (known = { at: -Infinity }))
    return known
  }

  async function count(portal: string, known: Known): Promise<Counts> {
    /* The time of the question: whoever has come or gone after it is not in the answer. */
    const at = performance.now()
    try {
      known.counts = await centrifugo.channels(`{all:${portal},*:${portal}.*}`)
      known.at = at
      return known.counts
    } finally {
      known.asking = undefined
    }
  }

  return {
    /** Connections in these channels together; `undefined` while the portal has never been counted. */
    async hear(portal: string, channels: readonly string[]): Promise<number | undefined> {
      const known = knownOf(portal)
      const age = performance.now() - known.at
      if (age > GUESS_MS) {
        /* The former count is better than none; the failure itself is told by the publication beside it. */
        const asking = (known.asking ??= count(portal, known)).catch(() => {})
        if (age > USABLE_MS) await asking
      }
      if (known.counts === undefined) return undefined
      let sum = 0
      for (const channel of channels) sum += known.counts.get(channel) ?? 0
      return sum
    },
    /** Not older than a second, or a failure. */
    async now(portal: string): Promise<Counts> {
      const known = knownOf(portal)
      if (known.counts !== undefined && performance.now() - known.at < NOW_MS) return known.counts
      return await (known.asking ??= count(portal, known))
    },
  }
}
