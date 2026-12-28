/* THE ENGINE HAS BEEN AWAY. A node of Centrifugo carries calls out as soon as its Valkey is back, and hears of publications only when it has
   subscribed again, once a second it tries: what is told between the two is in the history and reaches no socket, and all that waited for the
   engine is told just then. The tabs would say `live` over old screens until Centrifugo compares their positions, for 40 s. So everybody is
   told to read again once the nodes hear. */

import { type Centrifugo, type EngineWatch, failureOf, PROBE } from './centrifugo.ts'

const HEARD_AGAIN_MS = 2_000
/* An engine that comes and goes does not have everybody read each time; the last time counts. */
const APART_MS = 10_000

/** `told`: everybody of all these channels has been told. */
export function createResync(
  { batch }: Pick<Centrifugo, 'batch'>,
  channels: readonly string[],
  told: () => void,
): EngineWatch {
  let isAway = false
  /* When it was back, by the clock on the wall: the other gate compares it with its own. */
  let backAt = 0
  /* An engine that has come back empty has forgotten it. */
  let saidHere = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function arm(ms: number): void {
    clearTimeout(timer)
    timer = setTimeout(() => void tell(), ms).unref()
  }

  /* Both gates have seen it, and people read once: the channel of the probe keeps when it was said last. When both ask at the same moment they
     find the same place in it, and that is the key. */
  async function tell(): Promise<void> {
    try {
      const [found] = await batch([{ history: { channel: PROBE, limit: 1, reverse: true } }])
      const { offset = 0, epoch = '', publications = [] } = found?.history ?? {}
      const saidAt = Math.max(saidHere, Number(publications[0]?.data.at ?? 0))
      if (isAway || saidAt >= backAt) return
      const early = saidAt + APART_MS - Date.now()
      if (early > 0) {
        arm(early)
        return
      }
      const key = `resync ${epoch}.${String(offset)}`
      const now = Date.now()
      const replies = await batch(
        [
          { broadcast: { channels, data: { t: '@resync', within: now - backAt }, idempotency_key: key } },
          { publish: { channel: PROBE, data: { at: now }, idempotency_key: key } },
        ],
        { isOrdered: true },
      )
      if (replies.some((reply) => failureOf(reply) !== undefined)) {
        isAway = true
        return
      }
      saidHere = now
      told()
    } catch {
      isAway = true
    }
  }

  return {
    failed() {
      isAway = true
    },
    carried() {
      if (!isAway) return
      isAway = false
      backAt = Date.now()
      arm(HEARD_AGAIN_MS)
    },
  }
}
