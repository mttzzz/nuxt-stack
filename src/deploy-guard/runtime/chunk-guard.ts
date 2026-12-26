import { timeoutSignal } from '../../errors/index.ts'
import type { ChunkReloadBlockedEventDetail } from '../events.ts'
import { failedChunkUrl, isStaleChunkError } from '../stale-chunk.ts'

/* A chunk failure in a running application: whether to reload the tab or not. */

const ATTEMPTS_KEY = 'chunk-reload:attempts'
const ATTEMPTS_WINDOW_MS = 5 * 60_000
const MAX_ATTEMPTS = 3
/* The chunk went missing right after an auto-retry: a third load in a row will not bring it back. */
const COOLDOWN_MS = 10_000

/* During a rollout both old and new pods respond: a single check could hit an old one, where the chunk still exists. */
const PROBES = 4
const PROBE_PAUSE_MS = 400
/* A network gone silent does not answer for minutes, while a person is waiting on their click. */
const DOCUMENT_ANSWER_MS = 5000

export interface ChunkGuardOptions {
  buildId: string
  /** A file of the same build. Safari does not name the failed chunk; then we check whether the build's files are alive at all. */
  entryUrl: string | undefined
  /** The document was opened by an auto-retry. */
  retried: boolean
  isLeaving: () => boolean
  /** Something in the tab would be lost with a reload: then it stays as it is. */
  isHeld?: () => boolean
  /** Reload the tab to `target`; without it, to the current page. */
  reload: (target?: string) => void
  report: (detail: ChunkReloadBlockedEventDetail) => void
}

interface ChunkGuard {
  /**
   * A chunk failed to load, but the tab works: it may be reloaded only if the chunk no longer exists.
   * `isAwaited: false` is a link preload: nobody is waiting for it, so the tab stays as is with everything
   * typed into it, and the click will open the page.
   */
  chunkFailed: (error: unknown, options: { isAwaited: boolean }) => Promise<void>
  /**
   * Page `target` did not open. The click has already failed, so the tab opens the page with a full load.
   * `isWanted`: whether the page is still awaited.
   * `true`: it will not open that way either: the tab stayed as is, and the person must be told about it.
   */
  navigationFailed: (error: unknown, target: string, isWanted: () => boolean) => Promise<boolean>
}

/* 403 is how S3 without list permission answers for a missing file. HTML is the SPA shell instead of a chunk. */
function isMissing(answer: string): boolean {
  return answer === '404' || answer === '403' || answer.endsWith(' html')
}

/* The URL is exactly the one that failed: chunks of past builds are often only on the CDN, and our own origin
   would answer 404 for them. `no-store`: the answer is needed from the server, not from the cache. No custom
   headers: with them a request to the CDN would require a preflight. */
async function probe(url: string): Promise<string> {
  try {
    const response = await fetch(url, { cache: 'no-store' })
    void response.body?.cancel()
    const isHtml = response.ok && (response.headers.get('content-type') ?? '').includes('text/html')
    return isHtml ? `${response.status} html` : String(response.status)
  } catch {
    return ''
  }
}

/* Will a new document get through. With no connection a live tab would be left with a white screen, and
   on a gateway "no server" response, with the gateway's page. */
async function canLoad(url: string): Promise<boolean> {
  try {
    const { status } = await fetch(url, {
      method: 'HEAD',
      cache: 'no-store',
      signal: timeoutSignal(DOCUMENT_ANSWER_MS),
    })
    return status < 500
  } catch {
    return false
  }
}

async function probeUntilMissing(url: string, answers: string[] = []): Promise<string[]> {
  if (answers.length > 0) {
    /* Not Promise.withResolvers: iOS < 17.4 does not have it. */
    await new Promise((resolve) => {
      setTimeout(resolve, PROBE_PAUSE_MS)
    })
  }
  const next = [...answers, await probe(url)]
  return next.length === PROBES || next.some(isMissing) ? next : probeUntilMissing(url, next)
}

/* How many times the tab has wanted to reload within the window, counting this one. In in-app browsers
   (Telegram, Instagram) and private modes merely accessing `sessionStorage` throws; then only the pause after
   an auto-retry protects against a loop. */
function countAttempt(): number {
  const now = Date.now()
  try {
    const recent = (sessionStorage.getItem(ATTEMPTS_KEY) ?? '')
      .split(',')
      .map(Number)
      .filter((at) => now - at < ATTEMPTS_WINDOW_MS)
    recent.push(now)
    sessionStorage.setItem(ATTEMPTS_KEY, recent.join(','))
    return recent.length
  } catch {
    return 1
  }
}

export function createChunkGuard(options: ChunkGuardOptions): ChunkGuard {
  const { buildId, report } = options
  const startedAt = Date.now()
  /* The check in progress: whether a person is waiting for its outcome. */
  let current: { isAwaited: boolean } | undefined
  let isPrefetchChecked = false

  /** `false`: the tab stays as it is. */
  function reload(error: unknown, probes: string[], target?: string): boolean {
    if (options.isHeld?.()) return false
    if (options.retried && Date.now() - startedAt < COOLDOWN_MS) {
      report({ reason: 'cooldown', error, buildId })
      return false
    }
    const attempts = countAttempt()
    if (attempts > MAX_ATTEMPTS) {
      report({ reason: 'circuit-breaker', error, probes, buildId, attempts, windowMs: ATTEMPTS_WINDOW_MS })
      return false
    }
    options.reload(target)
    return true
  }

  return {
    async chunkFailed(error, { isAwaited }) {
      if (options.isLeaving() || !isStaleChunkError(error)) {
        return
      }
      /* Chunks go missing together, so they all share one outcome. */
      if (current !== undefined) {
        current.isAwaited ||= isAwaited
        return
      }
      /* A mouse moved across the menu makes them fail one after another: one check per document is enough. */
      if (!isAwaited && isPrefetchChecked) {
        return
      }
      isPrefetchChecked ||= !isAwaited
      const check = { isAwaited }
      current = check
      const url = failedChunkUrl(error) ?? options.entryUrl
      const probes = url === undefined ? [] : await probeUntilMissing(url)
      const isGone = probes.some(isMissing)
      const canReload = isGone && check.isAwaited && (await canLoad(location.href))
      current = undefined
      /* While we were checking, a failed navigation already reloaded the tab, or the person left on their own. */
      if (options.isLeaving()) {
        return
      }
      if (canReload) reload(error, probes)
      else if (!isGone || check.isAwaited) report({ reason: 'not-stale', error, probes, buildId })
    },
    async navigationFailed(error, target, isWanted) {
      if (options.isLeaving() || !isStaleChunkError(error)) return false
      const canReload = await canLoad(target)
      if (options.isLeaving() || !isWanted()) return false
      return !canReload || !reload(error, [], target)
    },
  }
}
