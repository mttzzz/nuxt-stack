/* WHAT A PORTAL AND THE PARTS IMPORT FROM THE TAB SIDE OF VOICE. No code of its own: a bundler puts a file that has any whole into the
   chunk of whoever imports from it, and a portal imports from here on every page (a plugin that calls `seedVoice`, its own search). What
   that takes is in `./every-page.ts`, what reads the summary in `./summary.ts`. */

export { answerOpenVoice, openVoice, seedVoice, voiceKeys } from './every-page.ts'
export {
  isNewsUnseen,
  newsAddress,
  newsAnchor,
  reachableNews,
  reachableTotal,
  request,
  useVoiceSeen,
  useVoiceSummary,
  type VoicePage,
  voicePageOf,
} from './summary.ts'
export type { VoiceAttachment, VoiceSummary } from './types.ts'
<<<<<<< HEAD

/** The summary is the root: invalidating it (a live signal of the project) reads again everything of voice that is on screen. */
export const voiceKeys = {
  summary: ['nuxt-stack', 'voice'],
  messages: ['nuxt-stack', 'voice', 'messages'],
  news: ['nuxt-stack', 'voice', 'news'],
  inbox: ['nuxt-stack', 'voice', 'inbox'],
} as const

/** Puts the summary that came with the project's first read into the cache: the menu then asks nothing of its own at the start. */
export function seedVoice(client: QueryClient, summary: VoiceSummary): void {
  client.setQueryData(voiceKeys.summary, summary)
}

/* Nuxt puts its `$fetch` into `globalThis`; the package has neither its auto-import nor its type. */
type Fetch = <T>(
  url: string,
  options?: { method?: string; headers?: Record<string, string>; body?: unknown; signal?: AbortSignal },
) => Promise<T>
/* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the caller names the answer, as with `$fetch<T>` */
export const request: Fetch = (url, options) => (Reflect.get(globalThis, '$fetch') as Fetch)(url, options)

/* A summary just seeded or just read is not asked for again when the menu is drawn anew: a phone draws it at every opening. */
const SUMMARY_STALE_MS = 60_000

export function useVoiceSummary() {
  return useQuery({
    queryKey: voiceKeys.summary,
    queryFn: ({ signal }) => request<VoiceSummary>('/api/voice', { signal }),
    staleTime: SUMMARY_STALE_MS,
    /* A menu without its dots is no reason for the strip over the page. */
    meta: { ownFailure: true, live: 'a dot in the menu, read again when it is drawn' },
  })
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

interface OpenMenu {
  open: (message?: number) => void
  isShown: () => boolean
}
/* The menus on the page: a phone draws a second one in its drawer. The one in sight answers `openVoice`: the panel of the other would lie
   behind the drawer. */
const menus = new Set<OpenMenu>()

function openInSight(message?: number): void {
  const all = [...menus]
  const menu = all.find(({ isShown }) => isShown()) ?? all[0]
  menu?.open(message)
}

/** Opens the chat with the team from the project's own button or search, on a message when given. Without the menu on the page it does
 *  nothing. */
export function openVoice(message?: number): void {
  /* The call often comes with the close of the drawer: once that is drawn, the menu in it is not the one in sight. */
  if (menus.size > 1) void nextTick(() => openInSight(message))
  else openInSight(message)
}

/** For a menu: it answers `openVoice` while it is on the page. Returns what takes it away. */
export function answerOpenVoice(menu: OpenMenu): () => void {
  menus.add(menu)
  return () => {
    menus.delete(menu)
  }
}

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
=======
>>>>>>> d4344bec
