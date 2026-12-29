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
/* The scrape comes every 15 s; whoever asks more often costs Centrifugo nothing more. */
const SHOWN_MS = 1_000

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

  /* For the metrics: of all portals at once, those nobody writes to as well. */
  let shown: { at: number; portals: ReadonlyMap<string, { sockets: number; people: number }> } | undefined
  async function look(): Promise<void> {
    const { counts } = await centrifugo.channels('{all:*,user:*,visit:*}')
    const found = new Map<string, { sockets: number; people: number }>()
    for (const [channel, connections] of counts) {
      const {
        kind = '',
        portal = '',
        person,
      } = /^(?<kind>[a-z]+):(?<portal>[\da-z-]+)(?:\.(?<person>.+))?$/u.exec(channel)?.groups ?? {}
      const own = found.get(portal) ?? { sockets: 0, people: 0 }
      found.set(portal, own)
      if (kind === 'all') own.sockets = connections
      else if (kind === 'user' && connections > (counts.get(`visit:${portal}.${person ?? ''}`) ?? 0)) own.people += 1
    }
    shown = { at: performance.now(), portals: found }
  }

  return {
    /** Connections by channel; `undefined` while the portal has never been counted. `ms`: how long a count that is long ago is waited for. */
    async hear(portal: string, ms = ATTEMPT_MS): Promise<ReadonlyMap<string, number> | undefined> {
      const known = knownOf(portal)
      const now = performance.now()
      const age = now - known.at
      /* Asked for by every publication, the dearest question of all would come the oftener the worse Centrifugo is. */
      if (age > GUESS_MS && now - known.failedAt > GUESS_MS) {
        /* The former count is better than none; the failure itself is told by the publication beside it. */
        const asking = (known.asking ??= count(portal, known)).catch(() => {})
        if (age > USABLE_MS && ms > 0) await withDeadline(asking, ms)
      }
      return known.last?.counts
    },
    /** Connections and people of every portal; `undefined` while Centrifugo is silent. */
    async everybody(): Promise<ReadonlyMap<string, { sockets: number; people: number }> | undefined> {
      if (shown === undefined || performance.now() - shown.at > SHOWN_MS) {
        try {
          await look()
        } catch {
          return undefined
        }
      }
      return shown?.portals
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
