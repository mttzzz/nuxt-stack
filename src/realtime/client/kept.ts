/* WHAT THE TAB HAS OF ITS LIVE READS, below `queryFn`: the answers as they came. A `queryFn` may map its answer and a project may change
   what it got, so neither can be told from the cache of vue-query. An answer lives here as long as its query lives there. */

import type { Query } from '@tanstack/vue-query'

import { applied, type Difference, type State, stateOf, textOf } from '../difference.ts'
import { NO_STATE, STATE_HEADER } from '../headers.ts'

/** Taken apart only when the first difference comes. */
type Answer = { name: string; text: string } | { name: string; state: State }

/* A query reads one address, seldom two, and a long list of `/tables` its first page and up to five portions. One whose address has the time in it
   would keep every answer. */
const ADDRESSES_MAX = 6

/* The text can be of another state than its name says: written by a serializer of the project's own. */
function stateBy(answer: Answer): State | undefined {
  if ('state' in answer) return answer.state
  const state = stateOf(JSON.parse(answer.text))
  return state?.name === answer.name ? state : undefined
}
const textBy = (answer: Answer): string => ('state' in answer ? textOf(answer.state) : answer.text)

function wordsOf({ headers }: Response): { way?: string | undefined; name?: string | undefined } {
  const [way, name] = (headers.get(STATE_HEADER) ?? '').split(' ')
  return { way, name }
}

/** As if the server had sent the whole. */
function response(text: string, url: string, sent?: Headers): Response {
  const headers = new Headers(sent)
  headers.set('content-type', 'application/json;charset=UTF-8')
  headers.delete('content-length')
  return Object.defineProperty(new Response(text, { headers }), 'url', { value: url })
}

export interface Kept {
  /** A whole answer with its state: the next read brings what has changed since. */
  take: (query: Query, url: string, answer: Response) => Promise<void>
  /** Sends the read with the state the tab has, and returns the whole answer, whatever the server has sent. */
  read: (query: Query, url: string, send: (state?: string) => Promise<Response>) => Promise<Response>
  /** A difference that has come in a message. `true`: a read of the query that begins in this very task is answered from here, without a
   *  request; `false`: nothing has changed here, and the query is to be read. */
  push: (query: Query, difference: Difference) => boolean
  /** The same when the server has said that the state is still this one. */
  confirm: (query: Query, name: string) => boolean
}

export function createKept(): Kept {
  /** `undefined`: the difference did not lead to what the server has named. It would not the next time either. */
  const answers = new WeakMap<Query, Map<string, Answer | undefined>>()
  /** The address whose answer was pushed and has not been read yet. */
  const pushed = new WeakMap<Query, string>()
  /** A later read would take it for an answer to its own question. */
  function offer(query: Query, url: string): void {
    pushed.set(query, url)
    setTimeout(() => pushed.delete(query))
  }

  function keep(query: Query, url: string, answer: Answer | undefined): void {
    const known = answers.get(query) ?? new Map<string, Answer | undefined>()
    answers.set(query, known)
    known.delete(url)
    known.set(url, answer)
    if (known.size > ADDRESSES_MAX) known.delete(known.keys().next().value!)
  }

  async function take(query: Query, url: string, answer: Response): Promise<void> {
    const { way, name } = wordsOf(answer)
    if (way !== 'whole' || name === undefined) return
    try {
      keep(query, url, { name, text: await answer.text() })
    } catch {
      /* The read was given up; whoever has asked hears of it from the answer itself. */
    }
  }

  return {
    take,
    push(query, difference) {
      for (const [url, former] of answers.get(query) ?? []) {
        const state = former && stateBy(former)
        const next = state && applied(state, difference)
        if (!next) continue
        keep(query, url, { name: next.name, state: next })
        offer(query, url)
        return true
      }
      return false
    },
    confirm(query, name) {
      for (const [url, former] of answers.get(query) ?? []) {
        if (former?.name !== name) continue
        offer(query, url)
        return true
      }
      return false
    },
    async read(query, url, send) {
      const known = answers.get(query)
      const former = known?.get(url)
      const isPushed = pushed.get(query) === url
      pushed.delete(query)
      if (isPushed && former) return response(textBy(former), url)
      if (former === undefined && known?.has(url)) return send()
      const answer = await send(former?.name ?? NO_STATE)
      const { way, name } = wordsOf(answer)
      if (name === undefined) return answer
      if (way === 'whole') {
        void take(query, url, answer.clone())
        return answer
      }
      if (way === 'same' && former?.name === name) return response(textBy(former), url, answer.headers)
      if (way === 'difference' && former !== undefined) {
        const state = stateBy(former)
        const difference: Difference = await answer.json()
        const next = state && applied(state, difference)
        if (next) {
          keep(query, url, { name: next.name, state: next })
          return response(textOf(next), url, answer.headers)
        }
      }
      keep(query, url, undefined)
      return send()
    },
  }
}
