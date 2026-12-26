/* THE ENDPOINTS of `/api/voice/**`; the module registers one route per handler. Each checks the sign-in or the ability itself, and in an
   «enter as» visit writes nothing: those would be words and marks of a person who did not make them. */

import { eq, sql } from 'drizzle-orm'
import { type EventHandler, getRouterParam, readBody, redirect } from 'nitro/h3'
import { z } from 'zod'

import { type Ability, allows, type SessionUser } from '../access/index.ts'
import { OWN_PATH } from '../access/own-path.ts'
import {
  defineAuthenticatedEventHandler,
  defineProtectedEventHandler,
  type ProtectedEvent,
} from '../access/server/index.ts'
import { badRequestAppError, forbiddenAppError, notFoundAppError } from '../errors/server.ts'
import { createOperations } from '../operations/index.ts'
import { OWN_VISIT } from '../people/visit.ts'
import type { createUploads } from '../uploads/index.ts'
import { claimShowing, launch, launches, withdraw } from './announcements.ts'
import {
  entryOf,
  fullOf,
  newsFor,
  personOf,
  printLine,
  quiet,
  signal,
  type TransactionOf,
  type VoiceDatabase,
  type VoiceOptions,
} from './core.ts'
import {
  addAnswer,
  addMessage,
  addPersonReply,
  assertUnderLimit,
  inboxMessage,
  inboxPage,
  markDone,
  markRead,
  ownMessage,
  ownMessages,
  takeMessage,
} from './messages.ts'
import { messages, seen, type StoredFile } from './schema.ts'
import {
  compareVersions,
  CONTEXT_MAX,
  FILES_MAX,
  type NewsPage,
  TEXT_MAX,
  type VoiceState,
  type VoiceSummary,
} from './types.ts'

/* The purpose of the files among the tickets of `/uploads` and the folder in the storage. */
export const PURPOSE = 'nuxt-stack/voice'

const NEWS_PAGE = 20
const READ_SECONDS = 300
/* What a browser shows without running anything of the file's own. The rest is downloaded. */
const INLINE: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'application/pdf',
])
const NO_FILES = 'Файлы здесь не принимают'

const id = z.coerce.number().int().positive().max(2_147_483_647)
const version = z.string().regex(/^\d{4}\.\d{2}\.\d{2}-\d{1,6}$/u)
const words = z
  .string()
  .trim()
  .min(1, 'Напишите текст сообщения')
  .max(TEXT_MAX, `Не длиннее ${String(TEXT_MAX)} знаков`)
const sendBody = z.object({
  text: words,
  page: z.string().trim().min(1).max(200),
  path: z
    .string()
    .max(2_000, 'Слишком длинный адрес страницы')
    .refine((path) => OWN_PATH.test(path) && !/\p{Cc}/u.test(path), 'Адрес страницы не из этого портала'),
  context: z
    .array(
      z.object({
        icon: z
          .string()
          .regex(/^[\w:-]{1,100}$/u)
          .optional(),
        label: z.string().min(1).max(100),
        value: z.string().max(500),
      }),
    )
    .max(CONTEXT_MAX, `Не больше ${String(CONTEXT_MAX)} приложенных строк`),
  files: z
    .array(z.string().min(1).max(500))
    .max(FILES_MAX, `Не больше ${String(FILES_MAX)} файлов`)
    .refine((keys) => new Set(keys).size === keys.length, 'Один файл приложен дважды'),
})
const textBody = z.object({ text: words })
const versionBody = z.object({ version })
const readMarks = z.object({ replies: z.array(id).max(1_000) })
const inboxQuery = z.object({
  state: z.enum(['open', 'taken', 'answered', 'done']).optional(),
  search: z.string().trim().max(200).optional(),
  before: id.optional(),
})

function parsed<Value>(schema: z.ZodType<Value>, value: unknown): Value {
  const result = schema.safeParse(value, { error: () => 'Некорректный запрос' })
  if (result.success) return result.data
  throw badRequestAppError(result.error.issues[0]!.message)
}

const bodyOf = async <Value>(event: ProtectedEvent, schema: z.ZodType<Value>): Promise<Value> =>
  parsed(schema, await readBody(event))

const idOf = (event: ProtectedEvent): number => parsed(id, getRouterParam(event, 'id'))

const isVisit = ({ context }: ProtectedEvent): boolean => typeof context.session.impersonatedBy === 'string'

/* A change of the person's words or of the team's ones: nobody makes it in another's name. */
function assertOwn(event: ProtectedEvent): void {
  if (isVisit(event)) throw forbiddenAppError(OWN_VISIT)
}

/** Never goes back to an older version: by the day and then the number, not as text. True when the mark has moved. */
async function markSeen(db: VoiceDatabase, person: string, seenVersion: string): Promise<boolean> {
  const moved = await db
    .insert(seen)
    .values({ person, version: seenVersion })
    .onConflictDoUpdate({
      target: seen.person,
      set: { version: sql`excluded.version` },
      setWhere: sql`(split_part(excluded.version, '-', 1), split_part(excluded.version, '-', 2)::int)
        > (split_part(${seen.version}, '-', 1), split_part(${seen.version}, '-', 2)::int)`,
    })
    .returning({ person: seen.person })
  return moved.length > 0
}

/** The handlers by the names the module registers them under. */
export type RouteName =
  | 'summary'
  | 'news'
  | 'seen'
  | 'messages'
  | 'send'
  | 'reply'
  | 'read'
  | 'ticket'
  | 'relay'
  | 'file'
  | 'inbox'
  | 'take'
  | 'answer'
  | 'done'
  | 'launches'
  | 'launch'
  | 'withdraw'
  | 'shown'

export interface RouteContext<Db extends VoiceDatabase> {
  options: VoiceOptions<Db>
  uploads: ReturnType<typeof createUploads<Db, typeof PURPOSE>> | undefined
  summary: (user: SessionUser, session: { impersonatedBy: string | null }) => Promise<VoiceSummary>
}

/* Each handler answers a failure of the database without the words of its query. */
const signedIn = <Result>(handler: (event: ProtectedEvent) => Promise<Result>) =>
  defineAuthenticatedEventHandler((event) => quiet(() => handler(event)))
const allowed = <Result>(ability: Ability, handler: (event: ProtectedEvent) => Promise<Result>) =>
  defineProtectedEventHandler(ability, (event) => quiet(() => handler(event)))

export function createRoutes<Db extends VoiceDatabase>({
  options,
  uploads,
  summary,
}: RouteContext<Db>): Record<RouteName, EventHandler> {
  const { db, people, answers, announces = answers, audiences, storage, changed, limit = 10 } = options
  const { runOnceInTransaction } = createOperations({ db })

  const send = signedIn(async (event) => {
    assertOwn(event)
    const body = await bodyOf(event, sendBody)
    const person = personOf(event.context.user)
    let added: number | undefined
    async function save(tx: TransactionOf<Db>, files: StoredFile[]): Promise<number> {
      await assertUnderLimit(tx, person, limit, event.res)
      added = await addMessage(tx, person, body, files)
      return added
    }
    let message: number
    if (body.files.length === 0) {
      message = await runOnceInTransaction(event, {
        userId: person,
        body,
        run: (tx) => save(tx, []),
        reply: (saved) => saved,
      })
    } else {
      if (!uploads) throw badRequestAppError(NO_FILES)
      message = await uploads.write(event, PURPOSE, {
        target: person,
        body: { ...body, keys: body.files },
        save: (tx, files) => save(tx, files),
      })
    }
    /* A repeat of the request gets the first answer and changes nothing. */
    if (added !== undefined) {
      printLine({ id: added, path: body.path, what: 'message', state: 'open' })
      await signal(changed, [person, 'team'])
    }
    return ownMessage(db, message)
  })

  const reply = signedIn(async (event) => {
    assertOwn(event)
    const message = idOf(event)
    const body = await bodyOf(event, textBody)
    const person = personOf(event.context.user)
    let change: { path: string } | undefined
    await runOnceInTransaction(event, {
      userId: person,
      body,
      async run(tx) {
        change = await addPersonReply(tx, { id: message, person, text: body.text, limit }, event.res)
        return message
      },
      reply: (saved) => saved,
    })
    if (change) {
      printLine({ id: message, path: change.path, what: 'reply', state: 'open' })
      await signal(changed, [person, 'team'])
    }
    return ownMessage(db, message)
  })

  const answer = allowed(answers, async (event) => {
    assertOwn(event)
    const message = idOf(event)
    const body = await bodyOf(event, textBody)
    const person = personOf(event.context.user)
    let change: { path: string; state: VoiceState; person: string } | undefined
    await runOnceInTransaction(event, {
      userId: person,
      body,
      async run(tx) {
        change = await addAnswer(tx, message, person, body.text)
        return message
      },
      reply: (saved) => saved,
    })
    if (change) {
      printLine({ id: message, path: change.path, what: 'reply', state: change.state })
      await signal(changed, [change.person, 'team'])
    }
    return inboxMessage(db, people, message)
  })

  return {
    summary: signedIn((event) => summary(event.context.user, event.context.session)),

    news: signedIn(async (event): Promise<NewsPage> => {
      const before = parsed(version.optional(), event.url.searchParams.get('before') ?? undefined)
      const entries = newsFor(event.context.user, audiences)
      const rest = before ? entries.filter((entry) => compareVersions(entry.version, before) < 0) : entries
      const page = rest.slice(0, NEWS_PAGE)
      return {
        data: page.map(fullOf),
        next: rest.length > NEWS_PAGE ? page.at(-1)!.version : null,
        total: entries.length,
      }
    }),

    seen: signedIn(async (event) => {
      const body = await bodyOf(event, versionBody)
      if (!isVisit(event)) {
        const person = personOf(event.context.user)
        if (await markSeen(db, person, body.version)) await signal(changed, [person])
      }
      return { ok: true as const }
    }),

    messages: signedIn((event) => ownMessages(db, personOf(event.context.user))),

    send,
    reply,

    read: signedIn(async (event) => {
      const body = await bodyOf(event, readMarks)
      if (!isVisit(event)) {
        const person = personOf(event.context.user)
        if (await markRead(db, person, body.replies)) await signal(changed, [person])
      }
      return { ok: true as const }
    }),

    ticket: signedIn(async (event) => {
      if (!uploads) throw notFoundAppError(NO_FILES)
      assertOwn(event)
      return uploads.issue(event, PURPOSE, { target: personOf(event.context.user), file: await readBody(event) })
    }),

    /* The way through the server for a browser that cannot reach the storage. */
    relay: signedIn(async (event) => {
      if (!uploads) throw notFoundAppError(NO_FILES)
      assertOwn(event)
      return uploads.relay(event)
    }),

    file: signedIn(async (event) => {
      const message = idOf(event)
      const index = parsed(z.coerce.number().int().nonnegative(), getRouterParam(event, 'index'))
      const [row] = await db
        .select({ person: messages.person, files: messages.files })
        .from(messages)
        .where(eq(messages.id, message))
      const { user } = event.context
      const file = row && (row.person === personOf(user) || allows(answers, user)) ? row.files[index] : undefined
      /* The same answer for a foreign message as for none: whose numbers exist is nobody's business. */
      if (!file || !storage) throw notFoundAppError('Файл не найден')
      const name = encodeURIComponent(file.name).replaceAll(
        /['()*]/gu,
        (char) => `%${char.codePointAt(0)!.toString(16).toUpperCase()}`,
      )
      const disposition = `${INLINE.has(file.type) ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`
      event.res.headers.set('cache-control', 'no-store')
      return redirect(storage.presignRead(file.key, { expiresIn: READ_SECONDS, contentDisposition: disposition }), 302)
    }),

    inbox: allowed(answers, async (event) =>
      inboxPage(db, people, parsed(inboxQuery, Object.fromEntries(event.url.searchParams))),
    ),

    take: allowed(answers, async (event) => {
      assertOwn(event)
      const message = idOf(event)
      const taken = await takeMessage(db, message)
      if (taken) {
        printLine({ id: message, path: taken.path, what: 'message', state: 'taken' })
        await signal(changed, [taken.person, 'team'])
      }
      return inboxMessage(db, people, message)
    }),

    answer,

    done: allowed(answers, async (event) => {
      assertOwn(event)
      const message = idOf(event)
      const body = await bodyOf(event, versionBody)
      if (!entryOf(body.version)) throw badRequestAppError('Такой записи нет в ленте обновлений')
      const person = personOf(event.context.user)
      const change = await db.transaction((tx) => markDone(tx, message, person, body.version))
      if (change) {
        printLine({ id: message, path: change.path, what: 'reply', state: 'done' })
        await signal(changed, [change.person, 'team'])
      }
      return inboxMessage(db, people, message)
    }),

    launches: allowed(announces, () => launches(db)),

    launch: allowed(announces, async (event) => {
      assertOwn(event)
      const body = await bodyOf(event, versionBody)
      await launch(db, body.version, personOf(event.context.user))
      return launches(db)
    }),

    withdraw: allowed(announces, async (event) => {
      assertOwn(event)
      await withdraw(db, idOf(event))
      return launches(db)
    }),

    shown: signedIn(async (event) => ({
      show: !isVisit(event) && (await claimShowing(db, event.context.user, audiences, idOf(event))),
    })),
  }
}
