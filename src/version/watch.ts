/* Is there a newer build, and is it safe to reload into it: two questions, two sources. Newer: `builds/latest.json`, which is on the CDN,
   while an old pod would answer wrongly mid-rollout. Safe: several HEADs of the page itself; while pods answer differently, a reload
   could land on an old one. But probes that agree may also all have hit old pods, so a single check is not enough to overrule
   `latest.json`. */

/** Build of the pod that answered. */
export const BUILD_HEADER = 'x-app-build-id'

const PROBES = 4
/* Pause between checks of the same kind: returns to the tab and API responses come in bursts. */
const GAP_MS = 15_000
const ANSWER_MS = 5_000
/* How long until a second identical check proves that the pods really are on another build while `latest.json` names the tab's own. */
const CONFIRM_MS = 60_000

export type BuildStatus = 'current' | 'outdated'

export interface BuildWatchOptions {
  /** Build of this tab. */
  buildId: string
  /** URL of `builds/latest.json` without a query. */
  latestUrl: string
  /** The current page: we probe it, not an endpoint behind a guard. */
  pageUrl: () => string
  /** The pods serve another build. Called once per build, until they return to this tab's own. */
  onNewBuild: (buildId: string) => void
  /** `fetch` without the tab's wrappers: probes must not start a check again. */
  request: (url: string, init: RequestInit) => Promise<Response>
}

export interface BuildWatch {
  /** `latest.json`, then probes on a mismatch or an unverified finding. At most once per 15 s; while a check
   * is running, returns that one. */
  poll: () => Promise<unknown>
  /**
   * The same after a broken render, with its own pause: the poll may have just seen the previous pods, but the
   * page has to be fixed now. One per burst of errors.
   */
  recheck: () => Promise<unknown>
  /** A pod response named a build other than the one the tab considers current: probe immediately, as
   * `latest.json` does not reveal a rollout rollback. */
  suspect: (buildId: string) => Promise<unknown>
  /** Fresh `latest.json` and probes, without a pause. If the CDN has not answered within 5 s: `current`. */
  status: () => Promise<BuildStatus>
  /** The build the pods agreed on, if it is not this tab's own. */
  newBuild: () => string | undefined
}

export function createBuildWatch({ buildId, latestUrl, pageUrl, onNewBuild, request }: BuildWatchOptions): BuildWatch {
  let found: string | undefined
  /* A foreign build that the pods agreed on contrary to `latest.json`, and when this was first seen. */
  let doubted: { build: string; at: number } | undefined
  let polledAt = Number.NEGATIVE_INFINITY
  let probedAt = Number.NEGATIVE_INFINITY
  let polling: Promise<void> | undefined
  let probing: Promise<string | undefined> | undefined
  let recheckedAt = Number.NEGATIVE_INFINITY
  let rechecking: Promise<void> | undefined

  /* Deadline for the request and for reading the body. Not `AbortSignal.timeout`: Chromium before 103 lacks it, `catch` would swallow the
     TypeError, and such a tab would silently never learn of a rollout. */
  async function answerOf<Result>(
    url: string,
    init: RequestInit,
    read: (response: Response) => Result,
  ): Promise<Awaited<Result>> {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), ANSWER_MS)
    try {
      return await read(await request(url, { ...init, cache: 'no-store', signal: abort.signal }))
    } finally {
      clearTimeout(timer)
    }
  }

  async function latest(): Promise<string | undefined> {
    try {
      const meta: unknown = await answerOf(`${latestUrl}?${String(Date.now())}`, {}, (response) =>
        response.ok ? response.json() : undefined,
      )
      return typeof meta === 'object' && meta !== null && 'id' in meta && typeof meta.id === 'string'
        ? meta.id
        : undefined
    } catch {
      /* No network or the CDN is busy: the next tick. */
      return undefined
    }
  }

  async function probe(): Promise<string> {
    try {
      return await answerOf(pageUrl(), { method: 'HEAD' }, (response) => response.headers.get(BUILD_HEADER) ?? '')
    } catch {
      return ''
    }
  }

  /* The build that all answering pods agreed on; `undefined` if they differ or none answered. `named` is the build from `latest.json`,
     if it has already been requested. */
  async function verify(named?: string): Promise<string | undefined> {
    const at = Date.now()
    probedAt = at
    const answers = await Promise.all(Array.from({ length: PROBES }, probe))
    const [fleet, ...others] = new Set(answers.filter((answer) => answer !== ''))
    if (fleet === undefined) return undefined
    if (others.length > 0) {
      doubted = undefined
      return undefined
    }
    if (fleet === buildId) {
      found = undefined
      doubted = undefined
    } else if (fleet !== found) {
      const id = named ?? (await latest())
      /* `latest.json` names the tab's own build after a rollback, and early in a rollout when all probes hit old
         pods. If it gives no answer, the two cases can't be told apart. */
      if (id === undefined || id === buildId) {
        if (doubted?.build !== fleet) doubted = { build: fleet, at }
        if (at - doubted.at < CONFIRM_MS) return fleet
      }
      doubted = undefined
      found = fleet
      onNewBuild(fleet)
    }
    return fleet
  }

  function probeFleet(named?: string): Promise<string | undefined> {
    probing ??= verify(named).finally(() => {
      probing = undefined
    })
    return probing
  }

  async function ask(): Promise<void> {
    const id = await latest()
    if ((id !== undefined && id !== buildId) || doubted !== undefined) await probeFleet(id)
  }

  return {
    poll() {
      if (polling === undefined && Date.now() - polledAt >= GAP_MS) {
        polledAt = Date.now()
        polling = ask().finally(() => {
          polling = undefined
        })
      }
      return polling ?? probing ?? Promise.resolve()
    },
    recheck() {
      if (rechecking === undefined || Date.now() - recheckedAt >= GAP_MS) {
        recheckedAt = Date.now()
        rechecking = ask()
      }
      return rechecking
    },
    suspect(build) {
      /* Our own build in a response counts only while another is considered released: the pods may have returned. */
      if (build === (found ?? buildId)) return Promise.resolve()
      return probing ?? (Date.now() - probedAt >= GAP_MS ? probeFleet() : Promise.resolve())
    },
    async status() {
      const id = await latest()
      if ((id === undefined || id === buildId) && found === undefined) return 'current'
      /* The pods' word outranks `latest.json`: all on our build means `current`. If they differ, it is `outdated`:
         the socket may have landed on a new one. */
      return (await probeFleet(id)) === buildId ? 'current' : 'outdated'
    },
    newBuild: () => found,
  }
}
