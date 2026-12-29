/* Apart from `./index.ts`: only a page that follows a stream loads it. */

import type { Position } from '../protocol.ts'
import type { Machine } from './machine.ts'
import { isBrowser, streams, tab } from './tab.ts'

/** `refused`: `getToken` has given none, or the server has taken the tab off. `off`: Centrifugo has no streams yet: go by the snapshot. `taken`: the
 *  same stream was joined again in this tab. `closed`: another person, or nobody. */
export type StreamEnd = 'refused' | 'off' | 'taken' | 'closed'

export interface StreamHandlers<Data extends object> {
  /** Where the snapshot stands that the page shows; `{ offset: 0, epoch: '' }` is before the first frame. */
  since: Position
  /** `token` of `realtime.streamPass`, from an endpoint of the portal that asks for the right. Asked for at the start and again when it is used
   *  up. `undefined`: no right, or the answer is over. An error: asked again later. */
  getToken: () => Promise<string | undefined>
  /** At the start and after each break, before the frames that were missed. `recovered: false`: what was missed cannot be had any more, and
   *  the frames go on after `position`: the page reads its snapshot and joins again from there. Joined again and again from the same place,
   *  it waits for the next time, up to half a minute. */
  joined?: (how: { recovered: boolean; position: Position }) => void
  /** In order, each once. */
  frame: (data: Data, offset: number) => void
  left?: (why: StreamEnd) => void
}

/**
 * The frames of `realtime.stream(id, …)`, over the connection of the tab, as soon as there is one. While the stream is joined the tab keeps
 * the connection out of sight too, for two hours at most. Returns how to leave.
 */
export function joinStream<Data extends object>(id: string, handlers: StreamHandlers<Data>): () => void {
  if (!isBrowser) return () => {}
  if (tab.machine) return tab.machine.join(id, handlers)
  /* It waits for the machinery like the rest. */
  const former = streams.get(id)
  const own = {
    left: (why: StreamEnd) => handlers.left?.(why),
    start: ({ join }: Pick<Machine, 'join'>) => {
      own.leave = join(id, handlers)
    },
    leave() {
      if (streams.get(id) === own) streams.delete(id)
    },
  }
  streams.set(id, own)
  if (former) queueMicrotask(() => former.left('taken'))
  return () => own.leave()
}
