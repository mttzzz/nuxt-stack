/* THE READS THAT LEAVE BEFORE THE MACHINERY IS THERE. When each has left, and the answer with its state, so that the next read brings only what
   has changed since. `./machine.ts` takes both over, also of a read that is still under way then. */

import type { QueryClient } from '@tanstack/vue-query'

import { sends } from '../../tables/live-lists.ts'
import { NO_STATE, STATE_HEADER } from '../headers.ts'
import { isLive, isLiveQuery } from './is-live.ts'
import { tab } from './tab.ts'

type EarlyAnswer = readonly [url: string, answer: Response]

export interface EarlyRead {
  startedAt: number
  answers: EarlyAnswer[]
  /** Set by the machinery, for a read that is still under way: the answers go there. */
  answer?: (answer: EarlyAnswer) => void
}

/** The last one of each live query, or of a live list of `/tables`. */
export const early = new WeakMap<object, EarlyRead>()

let leaving: EarlyRead | undefined

/* The request itself is sent in the same task. */
function leave(whose: object, isIt: boolean): void {
  const own = (leaving = isIt ? { startedAt: Date.now(), answers: [] } : undefined)
  if (!own) return
  early.set(whose, own)
  setTimeout(() => {
    if (leaving === own) leaving = undefined
  })
}

/** Returns how to stop. */
export function noteReads(client: QueryClient): () => void {
  sends.tell = (list) => leave(list, isLive({ live: list.live() }))
  return client.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'fetch') leave(event.query, isLiveQuery(event.query))
  })
}

/** A write may leave in the same task as a read, and is none. */
export const isRead = (input: RequestInfo | URL, init?: RequestInit): boolean =>
  /^get$/iu.test(init?.method ?? (input instanceof Request ? input.method : 'get'))

let plain: typeof fetch | undefined

/** Once for the page: whoever wraps `fetch` later stands over this one. Returns the former one. */
export function wrapFetch(): typeof fetch {
  if (plain) return plain
  const original = (plain = globalThis.fetch)
  async function sent(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    if (tab.machine) return tab.machine.send(input, init)
    const own = leaving
    if (!own || !isRead(input, init)) return original(input, init)
    const request = new Request(input, init)
    if (!request.url.startsWith(`${location.origin}/`)) return original(request)
    request.headers.set(STATE_HEADER, NO_STATE)
    const answer = await original(request)
    const noted: EarlyAnswer = [request.url, answer.clone()]
    if (own.answer) own.answer(noted)
    else own.answers.push(noted)
    return answer
  }
  globalThis.fetch = Object.assign(sent, original)
  return original
}
