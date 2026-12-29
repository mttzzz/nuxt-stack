/* THE ANSWER OF A MODEL, frame by frame, to whoever watches it. A mark that was lost is made up for by a read later; a frame is not: one that
   comes late would stand after a newer one, and the portal has a snapshot that heals a hole. So nothing is owed here, nothing is merged,
   and the caller is told what has become of every frame. */

import { createLogThrottle } from '../sentry/runtime/utils/log-throttle.ts'
import { gateFromEnv, type Reply } from './gate-client.ts'
import { gateFor, WAY_MS } from './patience.ts'
import {
  type GateCalls,
  isCircle,
  isStream,
  type Position,
  STREAM_BYTES_MAX,
  STREAM_TOPIC,
  type StreamName,
} from './protocol.ts'
import { passSeconds } from './routes.ts'
import { logger, type Sender } from './send.ts'
import { count } from './stats.ts'

/** `lost`: no answer in time, or no room for it now. `off`: there are no streams here, no gate or none for this portal, and the tabs live by
 *  the snapshot. `refused`: a defect of the call, named in the log. */
export interface NotStreamed {
  is: 'lost' | 'off' | 'refused'
}
/** `position`: of exactly this frame. */
export type Streamed = { is: 'written'; position: Position } | NotStreamed
export type StreamPass = { is: 'given'; token: string; seconds: number } | NotStreamed

export interface StreamOptions {
  /** A name of this very frame, over all attempts of the producer too: said again, it is not written twice and is answered with the position of
   *  the first. Without a `seq` within five minutes; beside one it tells a repeat from another frame with the same number, which is `lost`. */
  key?: string
  /** Grows with every frame of the stream, an empty one too, over all attempts of the producer: one that was given up and comes after a newer
   *  one is dropped, and is `lost`. */
  seq?: number
  /** How long the answer is waited for, 2,500 ms when not given. From 1,000 on a node that hangs costs no frame. */
  patience?: number
}

const KEY_MAX = 200
/* A gate that was silent twice in a row is asked by one frame in a while, and the others do not wait for it. */
const SILENT_MS = 1_000
const SILENT_MAX_MS = 5_000

/* What the call says was looked at before it was sent. So 422 is the word of a gate of a former version, to which a stream is no circle;
   403 of one that has none for this portal. */
const failureOf = ({ is, status }: Exclude<Reply<keyof GateCalls>, { is: 'done' }>): NotStreamed => ({
  is: status === 403 || status === 422 ? 'off' : is,
})

export function createStreams({ call }: Pick<Sender, 'call'>) {
  const defects = createLogThrottle(60 * 60_000)
  let silences = 0
  let silentUntil = 0
  let notedAt = 0

  /** In the log once for a stream: an answer has thousands of frames. */
  function refused(id: string, complaint: string): NotStreamed {
    const suppressed = defects(`${id} ${complaint}`)
    if (suppressed !== undefined) logger.error(`поток: ${complaint}`, { id, suppressed })
    return { is: 'refused' }
  }

  function noteSilence(reply: Reply<'publish'>, startedAt: number): void {
    const isSilent = reply.is === 'lost' && (reply.status === undefined || reply.status >= 500)
    /* The same one, met by an answer beside. */
    if (isSilent && startedAt < notedAt) return
    if (isSilent) notedAt = performance.now()
    silences = isSilent ? silences + 1 : 0
    silentUntil = silences < 2 ? 0 : performance.now() + Math.min(SILENT_MS * 2 ** (silences - 2), SILENT_MAX_MS)
  }

  return {
    async stream(id: string, data: object, { key, seq, patience }: StreamOptions = {}): Promise<Streamed> {
      const to: StreamName = `stream/${id}`
      if (!isStream(to)) return refused(id, 'такого имени быть не может')
      if (key === '' || (key?.length ?? 0) > KEY_MAX) return refused(id, 'ключ — от 1 до 200 знаков')
      if (seq !== undefined && !(Number.isSafeInteger(seq) && seq > 0)) return refused(id, 'seq — целое от 1')
      if (patience !== undefined && !(patience > WAY_MS)) return refused(id, `patience — больше ${String(WAY_MS)} мс`)
      if (Buffer.byteLength(JSON.stringify(data)) > STREAM_BYTES_MAX) return refused(id, 'кадр больше 256 КБ')
      const gate = gateFromEnv()
      if (!gate) return { is: 'off' }
      if (performance.now() < silentUntil) return { is: 'lost' }
      const frame = { t: STREAM_TOPIC, d: data }
      /* The second attempt of the call may go to the other gate. */
      const message = {
        to: [to],
        frame,
        key: key ?? (seq === undefined ? crypto.randomUUID() : undefined),
        seq,
      } as const
      const body = { messages: [message], ...(patience !== undefined && { patience: gateFor(patience) }) }
      const startedAt = performance.now()
      const reply = await call(gate, 'publish', body, { about: 'stream', ms: patience })
      noteSilence(reply, startedAt)
      if (reply.is !== 'done') return failureOf(reply)
      const [position] = reply.answer.published
      return position ? { is: 'written', position } : { is: 'lost' }
    },

    async streamPass(person: string, id: string): Promise<StreamPass> {
      const circle: StreamName = `stream/${id}`
      if (!isStream(circle) || !isCircle(`user/${person}`))
        return refused(id, 'такого имени или человека быть не может')
      const gate = gateFromEnv()
      if (!gate) return { is: 'off' }
      const seconds = passSeconds()
      const reply = await call(gate, 'itemToken', { user: person, circle, seconds }, { about: 'stream' })
      if (reply.is !== 'done') {
        const failure = failureOf(reply)
        count('passes', 1, 'stream', failure.is === 'lost' ? 'silent' : 'failed')
        return failure
      }
      count('passes', 1, 'stream', 'given')
      return { is: 'given', token: reply.answer.token, seconds }
    },
  }
}
