/* THE REPORT OF A TAB, with each pass it asks for: what it has counted, and for how long it was open. Nobody else can say the latter: a
   hidden tab may have no connection, so the tabs of a browser count one another over a `BroadcastChannel`, once in the life of a pass. Not by a
   lock each of them would hold: Chrome never puts a tab with a lock to sleep. */

import { sumsOf, textOf } from '../sums.ts'
import { sums } from './sums.ts'

/* A tab that is closed leaves what it has counted here, for the next pass of any other: most live for less than one pass. */
const LEFT = 'nuxt-stack:realtime-report'
const LEFT_MS = 15 * 60_000
/* A pass lives for ten minutes. More is a computer that slept. */
const SPAN_MAX_MS = 11 * 60_000

type Word = { ask: string } | { to: string; isAsleep: boolean }

export interface Report {
  /** The connection is given up until the tab wakes: from now on its neighbours speak for it. */
  setAsleep: (isAsleep: boolean) => void
  /** Everything counted since the last time. */
  take: () => string
  /** It has not arrived. */
  putBack: (text: string) => void
  stop: () => void
}

/* The storage of a browser may be closed to the page. */
function attempt<Result>(work: () => Result): Result | undefined {
  try {
    return work()
  } catch {
    return undefined
  }
}

function putBack(text: string): void {
  for (const sum of sumsOf(text)) sums.add(sum)
}

export function createReport(): Report {
  const neighbours = attempt(() => new BroadcastChannel(LEFT))
  /* oxlint-disable-next-line unicorn/require-post-message-target-origin -- that is of windows, a channel has none */
  const say = (word: Word): void => neighbours?.postMessage(word)
  const listeners = new AbortController()
  let isAsleep = false
  let isVisible = document.visibilityState !== 'hidden'
  let since = performance.now()
  let question = ''
  /* What the neighbours have answered to the last question. */
  let awake = 0
  let asleep = 0
  /* Of the time since it, for the neighbours that do not report. */
  let lived = 0

  function settle(): void {
    const now = performance.now()
    const seconds = Math.min(SPAN_MAX_MS, now - since) / 1000
    since = now
    if (isAsleep) return
    sums.count('tab_seconds', seconds, isVisible ? 'visible' : 'hidden')
    lived += seconds
  }

  /* Each of the tabs with a connection asks, so each speaks for its part of those without. */
  function count(): void {
    settle()
    sums.count('tab_seconds', (lived * asleep) / (awake + 1), 'asleep')
    lived = 0
  }

  function ask(): void {
    question = String(Math.random())
    awake = 0
    asleep = 0
    say({ ask: question })
  }

  neighbours?.addEventListener('message', ({ data }: MessageEvent<Word>) => {
    if ('ask' in data) say({ to: data.ask, isAsleep })
    else if (data.to === question) {
      if (data.isAsleep) asleep += 1
      else awake += 1
    }
  })
  const { signal } = listeners
  document.addEventListener(
    'visibilitychange',
    () => {
      settle()
      isVisible = document.visibilityState !== 'hidden'
    },
    { signal },
  )
  function leave(): void {
    count()
    const text = [textOf(sums.take()), left()].filter(Boolean).join(';')
    if (text) attempt(() => localStorage.setItem(LEFT, `${String(Date.now())} ${text}`))
  }
  window.addEventListener('pagehide', leave, { signal })

  /** What closed tabs have left, once. */
  function left(): string {
    const kept = attempt(() => localStorage.getItem(LEFT)) ?? ''
    if (kept === '') return ''
    attempt(() => localStorage.removeItem(LEFT))
    const at = kept.indexOf(' ')
    return Math.abs(Date.now() - Number(kept.slice(0, at))) < LEFT_MS ? kept.slice(at + 1) : ''
  }

  return {
    setAsleep(next) {
      settle()
      isAsleep = next
    },
    take() {
      count()
      ask()
      putBack(left())
      return textOf(sums.take())
    },
    putBack,
    stop() {
      leave()
      listeners.abort()
      neighbours?.close()
    },
  }
}
