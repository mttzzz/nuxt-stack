/* WHO IS THERE. The list of a portal's channels with their connections is taken from Centrifugo as a whole and kept for a
   while: the size of an audience and the presence of a person are read from it. The presence of Centrifugo itself is off, it
   would write to Valkey for every open tab every half a minute. */

import { withDeadline } from '../../server/deadline.ts'
import { ATTEMPT_MS } from '../patience.ts'
import type { Centrifugo } from './centrifugo.ts'

/* The tab spreads its reading by the size and the rate counts deliveries by it: a guess will do. */
const GUESS_MS = 5_000
/* After a quiet hour the count is worth waiting for: the first publication may be the one to everybody. */
const USABLE_MS = 60_000
/* A list of people asked about one after another costs one count. */
const NOW_MS = 1_000

interface Count {
  counts: ReadonlyMap<string, number>
  /** Nobody is missing in it. */
  isWhole: boolean
}

interface Known {
  last?: Count
  at: number
  failedAt: number
  asking?: Promise<Count> | undefined
}

export function createAudience(centrifugo: Pick<Centrifugo, 'channels'>) {
  const portals = new Map<string, Known>()

  function knownOf(portal: string): Known {
    let known = portals.get(portal)
    if (known === undefined) portals.set(portal, (known = { at: -Infinity, failedAt: -Infinity }))
    return known
  }

  async function count(portal: string, known: Known): Promise<Count> {
    /* The time of the question: whoever has come or gone after it is not in the answer. */
    const at = performance.now()
    try {
      known.last = await centrifugo.channels(`{all:${portal},*:${portal}.*}`)
      known.at = at
      return known.last
    } catch (error) {
      known.failedAt = performance.now()
      throw error
    } finally {
      known.asking = undefined
    }
  }

  return {
    /** Connections in these channels together; `undefined` while the portal has never been counted. */
    async hear(portal: string, channels: readonly string[]): Promise<number | undefined> {
      const known = knownOf(portal)
      const now = performance.now()
      const age = now - known.at
      /* Asked for by every publication, the dearest question of all would come the oftener the worse Centrifugo is. */
      if (age > GUESS_MS && now - known.failedAt > GUESS_MS) {
        /* The former count is better than none; the failure itself is told by the publication beside it. */
        const asking = (known.asking ??= count(portal, known)).catch(() => {})
        if (age > USABLE_MS) await withDeadline(asking, ATTEMPT_MS)
      }
      if (known.last === undefined) return undefined
      let sum = 0
      for (const channel of channels) sum += known.last.counts.get(channel) ?? 0
      return sum
    },
    /** The channels that have a connection, by a count that is asked for now: whoever joins a record later reads it then, and whoever has
     *  joined before is in it. `undefined`: it cannot be known. */
    async open(portal: string): Promise<string[] | undefined> {
      const known = knownOf(portal)
      try {
        /* One under way may have been asked before the change was made. */
        await known.asking?.catch(() => {})
        const { counts, isWhole } = await (known.asking ??= count(portal, known))
        return isWhole ? [...counts.keys()] : undefined
      } catch {
        return undefined
      }
    },
    /** Not older than a second, or a failure. */
    async now(portal: string): Promise<Count> {
      const known = knownOf(portal)
      if (known.last !== undefined && performance.now() - known.at < NOW_MS) return known.last
      return await (known.asking ??= count(portal, known))
    },
  }
}
