/* The routes of `/api/voice` answered inside the browser by `page.route`, as the contract describes them, from typed samples. */

import type { BrowserContext, Route } from 'playwright-core'

import {
  compareVersions,
  type InboxMessage,
  type InboxPage,
  type NewsEntry,
  type NewsPage,
  type VoiceAnnouncement,
  type VoiceLaunch,
  type VoiceState,
  type VoiceSummary,
} from '../../src/voice/types.ts'
import { feed, inboxMessages, launches } from './pages-samples.ts'

export interface VoiceStand {
  news: NewsEntry[]
  inbox: InboxMessage[]
  launches: VoiceLaunch[]
  summary: Partial<VoiceSummary>
  /** What `shown` answers. */
  show: boolean
  /** Writes and reads of news, in order: `POST /api/voice/seen {"version":"…"}`. */
  asked: string[]
  /** A refusal instead of the answer: `undefined` — answer as usual. */
  refuse?: (method: string, url: URL) => { status: number; message?: string } | undefined
}

export const stand = (changes: Partial<VoiceStand> = {}): VoiceStand => ({
  news: feed(),
  inbox: inboxMessages(),
  launches: launches(),
  summary: {},
  show: true,
  asked: [],
  ...changes,
})

export const announcement = (entry: NewsEntry, id = 3): VoiceAnnouncement => ({ ...entry, id })

const NEWS_PAGE = 20
const INBOX_PAGE = 30

function newsPage(all: NewsEntry[], before: string | null): NewsPage {
  const older = before === null ? all : all.filter(({ version }) => compareVersions(version, before) < 0)
  const data = older.slice(0, NEWS_PAGE)
  return { data, next: older.length > data.length ? data.at(-1)!.version : null, total: all.length }
}

function inboxPage(all: InboxMessage[], query: URLSearchParams): InboxPage {
  const [state, search, before] = [
    query.get('state'),
    query.get('search')?.toLocaleLowerCase('ru'),
    query.get('before'),
  ]
  const matching = all.filter(
    (message) =>
      !search ||
      [message.text, ...message.replies.map(({ text }) => text)].join(' ').toLocaleLowerCase('ru').includes(search),
  )
  const counts: InboxPage['counts'] = { all: matching.length, open: 0, taken: 0, answered: 0, done: 0 }
  for (const message of matching) counts[message.state] += 1
  const chosen = matching
    .filter((message) => !state || message.state === (state as VoiceState))
    .filter((message) => before === null || message.id < Number(before))
    .toSorted((one, other) => other.id - one.id)
  const data = chosen.slice(0, INBOX_PAGE)
  return { data, next: chosen.length > data.length ? data.at(-1)!.id : null, counts }
}

function summaryOf(state: VoiceStand): VoiceSummary {
  const [newest] = state.news
  return {
    news: state.news.slice(0, NEWS_PAGE),
    totals: [...Map.groupBy(state.news, ({ to }) => to ?? null)].map(([to, { length }]) => ({ to, count: length })),
    seen: newest && state.news[1] ? state.news[1].version : null,
    unread: 0,
    waiting: state.inbox.filter((message) => message.state === 'open').length,
    hasFiles: true,
    team: 'Команда my-app',
    person: 'u100',
    ...state.summary,
  }
}

let replyId = 1000

function answer(route: Route, state: VoiceStand): Promise<void> {
  const request = route.request()
  const url = new URL(request.url())
  const method = request.method()
  const path = url.pathname.replace('/api/voice', '')
  const body: unknown = method === 'POST' ? (request.postDataJSON() ?? undefined) : undefined
  state.asked.push(`${method} ${url.pathname}${url.search}${body === undefined ? '' : ` ${JSON.stringify(body)}`}`)
  const refused = state.refuse?.(method, url)
  if (refused) {
    return route.fulfill({
      status: refused.status,
      json: {
        statusCode: refused.status,
        message: refused.message ?? 'Internal Server Error',
        data: { code: 'REFUSED' },
      },
    })
  }
  const json = (value: unknown): Promise<void> => route.fulfill({ json: value })
  const now = new Date().toISOString()

  if (path === '' && method === 'GET') return json(summaryOf(state))
  if (path === '/news') return json(newsPage(state.news, url.searchParams.get('before')))
  if (path === '/messages' && method === 'GET') return json([])
  if (path === '/seen' || path === '/messages/read') return json({ ok: true })
  if (path === '/inbox') return json(inboxPage(state.inbox, url.searchParams))

  const [, root, id, verb] = path.split('/')
  if (root === 'inbox') {
    const at = state.inbox.findIndex((message) => message.id === Number(id))
    const message = state.inbox[at]
    if (!message) return route.fulfill({ status: 404, json: { message: 'Нет такого сообщения' } })
    let next: InboxMessage = message
    if (verb === 'take') next = { ...message, state: 'taken' }
    if (verb === 'answer') {
      const { text } = body as { text: string }
      next = {
        ...message,
        state: 'answered',
        replies: [...message.replies, { id: (replyId += 1), from: 'team', text, files: [], at: now }],
      }
    }
    if (verb === 'done') {
      const { version } = body as { version: string }
      const entry = state.news.find((one) => one.version === version)!
      next = {
        ...message,
        state: 'done',
        replies: [
          ...message.replies,
          {
            id: (replyId += 1),
            from: 'team',
            text: 'Сделали.',
            files: [],
            at: now,
            news: { version, date: entry.date, title: entry.title },
          },
        ],
      }
    }
    state.inbox[at] = next
    return json(next)
  }
  if (root === 'announcements') {
    if (id === undefined && method === 'POST') {
      const { version } = body as { version: string }
      const entry = state.news.find((one) => one.version === version)!
      state.launches = [
        {
          id: (state.launches[0]?.id ?? 0) + 1,
          version,
          entry: { version, date: entry.date, title: entry.title },
          startedAt: now,
          expiresAt: new Date(Date.now() + 7 * 24 * 3_600_000).toISOString(),
          endedAt: null,
          status: 'active',
          shown: 0,
        },
        ...state.launches.map((one) =>
          one.status === 'active' ? { ...one, status: 'replaced' as const, endedAt: now } : one,
        ),
      ]
    }
    if (verb === 'withdraw') {
      state.launches = state.launches.map((one) =>
        one.id === Number(id) ? { ...one, status: 'withdrawn' as const, endedAt: now } : one,
      )
    }
    return json(verb === 'shown' ? { show: state.show } : state.launches)
  }
  return route.fulfill({ status: 404, json: { message: `Нет адреса ${path}` } })
}

/** Answers every `/api/voice` request of the context from `state`, which the test may change as it goes. */
export async function answerVoice(context: BrowserContext, state: VoiceStand): Promise<void> {
  await context.route(/\/api\/voice(?:\/|\?|$)/u, (route) => answer(route, state))
}
