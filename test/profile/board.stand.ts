/* The built fixture of the profile behind a server that answers `/api/voice` and `/api/avatars` itself: the conversation of a portal is
   chosen by the cookie its tab sets. */
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import { AVATAR_ROUTE, avatarAddress } from '../../src/avatars/types.ts'
import type { VoiceMessage, VoiceReply, VoiceSummary } from '../../src/voice/types.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* Today at this hour of the machine that runs the test and its browser. */
const at = (hours: number, minutes: number, daysAgo = 0): string => {
  const now = new Date()
  now.setDate(now.getDate() - daysAgo)
  now.setHours(hours, minutes, 0, 0)
  return now.toISOString()
}

const reply = (id: number, from: VoiceReply['from'], text: string, moment: string, isUnread = false): VoiceReply => ({
  id,
  from,
  text,
  files: [],
  at: moment,
  ...(isUnread && { isUnread }),
})
const message = (id: number, text: string, moment: string, replies: VoiceReply[] = []): VoiceMessage => ({
  id,
  text,
  page: 'Профиль',
  state: replies.length > 0 ? 'answered' : 'open',
  at: moment,
  files: [],
  replies,
})

const CHATS: Record<string, () => VoiceMessage[]> = {
  money: () => [
    message(1, 'Скачиваю картинки по одной, их сорок', at(17, 2, 1), [
      reply(1, 'team', 'Поняли, сделаем скачивание партии', at(17, 40, 1)),
      reply(2, 'team', 'Готово: теперь партию можно скачать одним архивом', at(11, 20), true),
    ]),
  ],
  shipping: () => [
    message(2, 'В неделе не видно, кто принял груз', at(15, 58, 1), [
      reply(3, 'team', 'Спасибо, посмотрим сегодня', at(16, 5, 1)),
    ]),
  ],
  offers: () => [message(3, 'Не вижу, как отправить предложение двум адресам', at(10, 2))],
  certs: () => [
    message(4, 'Не хватает фильтра по эксперту', at(9, 0, 3), [reply(4, 'team', 'Добавили', at(12, 0, 3))]),
  ],
  report: () => [
    message(5, 'Можно видеть продажи по дням?', at(12, 10), [
      reply(5, 'team', 'Добавим таблицу по дням на этой неделе', at(12, 41), true),
    ]),
  ],
}
CHATS.stress = CHATS.money!
CHATS.fresh = () => []
CHATS.crew = () => [
  message(
    6,
    'Не видно, кто принял груз',
    at(9, 0, 1),
    Array.from({ length: 8 }, (_, index) =>
      reply(
        10 + index,
        index % 2 === 0 ? 'team' : 'person',
        `Строка ${String(index + 1)} переписки`,
        at(10 + index, 0, 1),
      ),
    ),
  ),
]

const FACE = Bun.file(join(import.meta.dir, 'fixtures/board/public/face.svg'))

export interface Api {
  /** The reads of the conversation wait for this. */
  hold: Promise<void> | undefined
  isChatFailing: boolean
  /** The methods and paths of what the tab has sent. */
  writes: string[]
}

export interface BoardStand {
  origin: string
  /** Where the project of the fixture was built. */
  dir: string
  api: Api
  reset: () => void
  stop: () => Promise<void>
}

const fresh = (): Api => ({ hold: undefined, isChatFailing: false, writes: [] })

/** `isWithoutVoice`: a portal that has neither `stack.voice` nor the dependencies of its tab. */
export async function startBoardStand({ isWithoutVoice = false } = {}): Promise<BoardStand> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/board'),
    project: ['@iconify-json', '@nuxt', 'drizzle-orm', 'postgres', 'tailwindcss', 'zod', '@tanstack'],
    missing: isWithoutVoice ? ['@tanstack'] : [],
  })
  if (isWithoutVoice) {
    /* What a portal without the part does not have: the tab's cache and the menu's two lines. */
    await rm(join(dir, 'app/plugins/query.client.ts'))
    await Promise.all(
      ['default', 'header', 'plain'].map((layout) =>
        Bun.write(join(dir, `app/layouts/${layout}.vue`), '<template><main><slot /></main></template>\n'),
      ),
    )
  }
  await buildFixture(dir, isWithoutVoice ? { FIXTURE_VOICE: 'off' } : {})
  const server = spawnServer(dir, {})
  const app = await listeningUrl(server)
  const api = fresh()

  const portalOf = (request: Request): string =>
    /(?:^|; )portal=(?<key>\w+)/u.exec(request.headers.get('cookie') ?? '')?.groups?.key ?? 'money'

  async function voice(request: Request, pathname: string): Promise<Response> {
    const messages = CHATS[portalOf(request)]?.() ?? []
    if (request.method !== 'GET') {
      api.writes.push(`${request.method} ${pathname}`)
      return Response.json({ ok: true, show: false })
    }
    if (pathname === '/api/voice/messages') {
      await api.hold
      return api.isChatFailing ? Response.json({ message: 'нет' }, { status: 500 }) : Response.json(messages)
    }
    const summary: VoiceSummary = {
      news: [],
      totals: [],
      seen: null,
      unread: messages.flatMap(({ replies }) => replies).filter(({ isUnread }) => isUnread).length,
      hasFiles: false,
      team: 'Команда my-app',
      person: 'u1',
    }
    return Response.json(summary)
  }

  async function avatars(request: Request, pathname: string): Promise<Response> {
    if (request.method === 'GET') return new Response(FACE, { headers: { 'content-type': 'image/svg+xml' } })
    api.writes.push(`${request.method} ${pathname}`)
    if (request.method === 'DELETE') return Response.json({ image: null })
    const hash = new Bun.CryptoHasher('sha256').update(await request.arrayBuffer()).digest('hex')
    return Response.json({ image: avatarAddress(hash) })
  }

  const stand = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 120,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      if (/^\/api\/voice(?:\/|$)/u.test(pathname)) return voice(request, pathname)
      if (pathname.startsWith(`${AVATAR_ROUTE}/`)) return avatars(request, pathname)
      const passed = await fetch(`${app}${pathname}${search}`, { method: request.method, headers: request.headers })
      const headers = new Headers(passed.headers)
      /* `fetch` has unpacked the body already. */
      headers.delete('content-encoding')
      headers.delete('content-length')
      return new Response(passed.body, { status: passed.status, headers })
    },
  })

  return {
    origin: `http://127.0.0.1:${stand.port}`,
    dir,
    api,
    reset: () => void Object.assign(api, fresh()),
    async stop() {
      await stand.stop(true)
      server.kill()
      await server.exited
      await removeFixture(dir)
    },
  }
}
