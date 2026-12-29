/* «ЧТО НОВОГО» AND «СКАЗАТЬ, ЧТО НЕУДОБНО» IN THE TAB: what both parts of the tab share. The menu takes it into the first screen, so only
   what the menu itself asks lives here: the calls of the panel and of the pages are in their own files. Imported through `./client.ts`. */

import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, shallowRef, watch } from 'vue'

import { rememberSaid } from '../errors/said.ts'
import { voiceKeys } from './every-page.ts'
import { compareVersions, LIVE, type NewsCard, type VoiceSummary } from './types.ts'

/* Nuxt puts its `$fetch` into `globalThis`; the package has neither its auto-import nor its type. */
type Fetch = <T>(
  url: string,
  options?: {
    method?: string
    headers?: Record<string, string>
    body?: unknown
    signal?: AbortSignal
    timeout?: number
  },
) => Promise<T>
/* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the caller names the answer, as with `$fetch<T>` */
export const request: Fetch = (url, options) => (Reflect.get(globalThis, '$fetch') as Fetch)(url, options)

/* A summary just seeded or just read is not asked for again when the menu is drawn anew: a phone draws it at every opening. */
const SUMMARY_STALE_MS = 60_000

export function useVoiceSummary() {
  /* What the project's own part is made of comes with the first answer. */
  const own = shallowRef<VoiceSummary['live']>()
  const summary = useQuery({
    queryKey: voiceKeys.summary,
    queryFn: ({ signal }) => request<VoiceSummary>('/api/voice', { signal }),
    staleTime: SUMMARY_STALE_MS,
    /* A menu without its dots is no reason for the strip over the page. */
    meta: computed(() => ({ ownFailure: true, live: [LIVE.messages, LIVE.seen, ...(own.value ?? [])] })),
  })
  watch(
    () => summary.data.value?.live,
    (live) => (own.value = live),
    { immediate: true, flush: 'sync' },
  )
  return summary
}

/** A page of the project's menu. */
export interface VoicePage {
  label: string
  /** An address inside the portal. */
  to: string
}

const pathOf = (address: string): string => address.split(/[?#]/u, 1)[0]!.replace(/(?<=.)\/+$/u, '')

/** The page of the menu an address is on: the page itself or what is under it, the longest one; `/` holds only itself. */
export function voicePageOf(address: string, pages: readonly VoicePage[]): VoicePage | undefined {
  const exact = pages.find(({ to }) => to === address)
  if (exact) return exact
  const path = pathOf(address)
  let found: VoicePage | undefined
  for (const page of pages) {
    const own = pathOf(page.to)
    const holds = path === own || (own !== '/' && path.startsWith(`${own}/`))
    if (holds && (!found || own.length > pathOf(found.to).length)) found = page
  }
  return found
}

/** The entries this person can open: one whose `to` is not a page of the menu is neither shown nor counted as unseen. */
export const reachableNews = <Entry extends Pick<NewsCard, 'to'>>(
  news: readonly Entry[],
  pages: readonly VoicePage[],
): Entry[] => news.filter(({ to }) => to === undefined || voicePageOf(to, pages) !== undefined)

/** How many entries of the feed this person can open, by the same rule. */
export const reachableTotal = (totals: VoiceSummary['totals'], pages: readonly VoicePage[]): number =>
  totals.reduce((sum, { to, count }) => (to === null || voicePageOf(to, pages) ? sum + count : sum), 0)

export const isNewsUnseen = ({ version }: Pick<NewsCard, 'version'>, seen: string | null): boolean =>
  seen === null || compareVersions(version, seen) > 0

/** The `id` of an entry in the feed: no dots, so that a router can scroll to it by the address. */
export const newsAnchor = (version: string): string => `v${version.replaceAll('.', '-')}`

/** Where an entry is read whole. */
export const newsAddress = (feed: string, version: string): { path: string; hash: string } => ({
  path: feed,
  hash: `#${newsAnchor(version)}`,
})

/**
 * Marks the news seen up to `version`: the dot goes at once, a failed request brings it back without a word. Not a mutation: the project's
 * client would report its failure. An older version and an «enter as» visit send nothing. Nobody asked for this write, so a `watchSession`
 * of the project must not speak of its failure either: it is taken as said.
 */
export function useVoiceSeen(): (version: string) => Promise<void> {
  const client = useQueryClient()
  const key = voiceKeys.summary
  return async (version) => {
    const summary = client.getQueryData<VoiceSummary>(key)
    if (summary && (summary.isVisit || !isNewsUnseen({ version }, summary.seen))) return
    /* A read sent before the write would bring the dot back. */
    if (summary) await client.cancelQueries({ queryKey: key, exact: true })
    client.setQueryData<VoiceSummary>(key, (now) => now && { ...now, seen: version })
    try {
      await request('/api/voice/seen', { method: 'POST', body: { version } })
    } catch (error) {
      rememberSaid(error)
      client.setQueryData<VoiceSummary>(key, (now) =>
        now?.seen === version ? { ...now, seen: summary?.seen ?? null } : now,
      )
    }
  }
}
