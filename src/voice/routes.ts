/* THE ENDPOINTS of `/api/voice/**`; the module registers one route per handler. Each checks the sign-in or the ability itself, and in an
   «enter as» visit writes nothing: those would be words and marks of a person who did not make them. */

import { eq } from 'drizzle-orm'
import { type EventHandler, getRouterParam, readBody, redirect } from 'nitro/h3'
import { z } from 'zod'

import { type Ability, allows, type SessionUser } from '../access/index.ts'
import { OWN_PATH } from '../access/own-path.ts'
import {
  defineAuthenticatedEventHandler,
  defineProtectedEventHandler,
  type ProtectedEvent,
} from '../access/server/index.ts'
import { badRequestAppError, forbiddenAppError, notFoundAppError, validationAppError } from '../errors/server.ts'
import { createOperations, operationKey } from '../operations/index.ts'
import { OWN_VISIT } from '../people/visit.ts'
import type { createUploads, Upload } from '../uploads/index.ts'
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
import { dispositionOf, isRecordingType } from './file-types.ts'
import {
  addAnswer,
  addMessage,
  addPersonReply,
  announce,
  assertUnderLimit,
  type AttachedFile,
  inboxMessage,
  inboxPage,
  markDone,
  markRead,
  ownMessage,
  ownMessages,
  takeMessage,
  writtenAs,
} from './messages.ts'
import { markSeen } from './persons.ts'
import type { RouteName } from './route-table.ts'
import { files, messages, PURPOSE } from './schema.ts'
import {
  compareVersions,
  CONTEXT_MAX,
  FILES_MAX,
  FILES_MAX_MB,
  type NewsPage,
  PEAKS_MAX,
  RECORDING_MAX_SECONDS,
  type SentFile,
  TEXT_MAX,
  type VoiceState,
  type VoiceSummary,
} from './types.ts'

const NEWS_PAGE = 20
const READ_SECONDS = 300
const MEGABYTE = 1024 * 1024
const NO_FILES = 'Файлы здесь не принимают'

const id = z.coerce.number().int().positive().max(2_147_483_647)
const version = z.string().regex(/^\d{4}\.\d{2}\.\d{2}-\d{1,6}$/u)
const text = z
  .string()
  .trim()
  .max(TEXT_MAX, `Не длиннее ${String(TEXT_MAX)} знаков`)
const recording = z.object({
  /* A recorder stops a moment after the limit: whole seconds are compared. */
  seconds: z
    .number()
    .min(0)
    .transform(Math.round)
    .pipe(z.number().max(RECORDING_MAX_SECONDS, `Запись не длиннее ${String(RECORDING_MAX_SECONDS / 60)} минут`)),
  peaks: z.array(z.number().min(0).max(100).transform(Math.round)).max(PEAKS_MAX),
})
const sentFiles = z
  .array(z.object({ key: z.string().min(1).max(500), recording: recording.optional() }))
  .max(FILES_MAX, `Не больше ${String(FILES_MAX)} файлов`)
  .refine((sent) => new Set(sent.map(({ key }) => key)).size === sent.length, 'Один файл приложен дважды')
/* Words or at least one file: a voice message needs no text. */
const saysSomething = ({ text: words, files: sent }: { text: string; files: unknown[] }): boolean =>
  words !== '' || sent.length > 0
const NOTHING_SAID = 'Напишите текст или приложите файл'
const pageName = z.string().trim().min(1).max(200)
const ownPath = z
  .string()
  .max(2_000, 'Слишком длинный адрес страницы')
  .refine((path) => OWN_PATH.test(path) && !/\p{Cc}/u.test(path), 'Адрес страницы не из этого портала')
const sendBody = z.object({
  text,
  page: pageName,
  path: ownPath,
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
  files: sentFiles,
})
const newMessage = sendBody.refine(saysSomething, NOTHING_SAID)
const newReply = z
  .object({
    text,
    files: sentFiles,
    quoted: z.literal(0).or(id).optional(),
    /* A tab of a build before 3.20.0 names no page. */
    page: pageName.optional(),
    path: ownPath.optional(),
  })
  .refine(saysSomething, NOTHING_SAID)
const answerBody = z.object({ text: text.min(1, 'Напишите текст ответа') })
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

/** What goes with the words: the sizes together, and a recording is sound of a kind a browser makes. `uploaded` is in the order of `sent`. */
export function attachedOf(sent: readonly SentFile[], uploaded: readonly Upload[]): AttachedFile[] {
  if (uploaded.reduce((sum, { size }) => sum + size, 0) > FILES_MAX_MB * MEGABYTE) {
    throw validationAppError(`Файлы вместе больше ${String(FILES_MAX_MB)} МБ`)
  }
  return uploaded.map((file, index) => {
    const { recording: taken } = sent[index]!
    if (taken && !isRecordingType(file.type)) {
      throw validationAppError('Голосовое сообщение в этом формате не принимается')
    }
    return { ...file, recording: taken }
  })
}

/* A change of the person's words or of the team's ones: nobody makes it in another's name. */
function assertOwn(event: ProtectedEvent): void {
  if (isVisit(event)) throw forbiddenAppError(OWN_VISIT)
}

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
  const { db, people, answers, announces = answers, audiences, storage, changed, limit = 60 } = options
  const { runOnceInTransaction } = createOperations({ db })
  /* A storage without a bucket, as of a build or a test stand, is no storage at all. */
  const takingFiles = () => (storage?.isConfigured() ? uploads : undefined)

  /* Words alone are written under the key of the request. With files the tickets are the key, so a repeat writes nothing twice. */
  async function written(
    event: ProtectedEvent,
    person: string,
    body: { files: SentFile[] },
    save: (tx: TransactionOf<Db>, uploaded: Upload[]) => Promise<number>,
  ): Promise<number> {
    if (body.files.length === 0) {
      return runOnceInTransaction(event, { userId: person, body, run: (tx) => save(tx, []), reply: (saved) => saved })
    }
    const taking = takingFiles()
    if (!taking) throw badRequestAppError(NO_FILES)
    const keys = body.files.map(({ key }) => key)
    return taking.write(event, PURPOSE, { target: person, body: { ...body, keys }, save })
  }

  const send = signedIn(async (event) => {
    assertOwn(event)
    const body = await bodyOf(event, newMessage)
    const person = personOf(event.context.user)
    const sentAs = operationKey(event)
    const before = sentAs && (await writtenAs(db, person, sentAs))
    if (before) return ownMessage(db, before)
    let added: number | undefined
    const message = await written(event, person, body, async (tx, uploaded) => {
      await assertUnderLimit(tx, person, limit, event.res)
      added = await addMessage(tx, person, body, attachedOf(body.files, uploaded), sentAs)
      return added
    })
    /* A repeat of the request gets the first answer and changes nothing. */
    if (added !== undefined) {
      /* Nothing of a new message has been read yet. */
      const voice = body.files.filter((file) => file.recording).length
      printLine({ id: added, path: body.path, what: 'message', state: 'open', voice, said: 1 })
      await signal(changed, [person, 'team'])
    }
    return ownMessage(db, message)
  })

  const reply = signedIn(async (event) => {
    assertOwn(event)
    const message = idOf(event)
    const body = await bodyOf(event, newReply)
    const person = personOf(event.context.user)
    const sentAs = operationKey(event)
    const before = sentAs && (await writtenAs(db, person, sentAs))
    if (before) return ownMessage(db, before)
    let change: { path: string } | undefined
    await written(event, person, body, async (tx, uploaded) => {
      const attached = attachedOf(body.files, uploaded)
      const { text: words, quoted, page: shown, path } = body
      const screen = shown !== undefined && path !== undefined ? { page: shown, path } : undefined
      const given = { id: message, person, text: words, quoted, screen, attached, limit, sentAs }
      change = await addPersonReply(tx, given, event.res)
      return message
    })
    if (change) {
      await announce(db, [{ id: message, path: change.path, what: 'reply', state: 'open' }])
      await signal(changed, [person, 'team'])
    }
    return ownMessage(db, message)
  })

  const answer = allowed(answers, async (event) => {
    assertOwn(event)
    const message = idOf(event)
    const body = await bodyOf(event, answerBody)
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
      await announce(db, [{ id: message, path: change.path, what: 'reply', state: change.state }])
      await signal(changed, [change.person, 'team'])
    }
    return inboxMessage(db, people, message)
  })

  return {
    summary: signedIn((event) => summary(event.context.user, event.context.session)),

    news: signedIn(async (event): Promise<NewsPage> => {
      const before = parsed(version.optional(), event.url.searchParams.get('before') ?? undefined)
      const entries = await newsFor(event.context.user, audiences)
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
      const taking = takingFiles()
      if (!taking) throw notFoundAppError(NO_FILES)
      assertOwn(event)
      return taking.issue(event, PURPOSE, { target: personOf(event.context.user), file: await readBody(event) })
    }),

    /* The way through the server for a browser that cannot reach the storage. */
    relay: signedIn(async (event) => {
      const taking = takingFiles()
      if (!taking) throw notFoundAppError(NO_FILES)
      assertOwn(event)
      return taking.relay(event)
    }),

    file: signedIn(async (event) => {
      const [file] = await db
        .select({ person: messages.person, key: files.key, name: files.name, type: files.type })
        .from(files)
        .innerJoin(messages, eq(messages.id, files.messageId))
        .where(eq(files.id, getRouterParam(event, 'id')!))
      const { user } = event.context
      /* The same answer for a foreign file as for none. */
      if (!file || !storage?.isConfigured() || (file.person !== personOf(user) && !allows(answers, user))) {
        throw notFoundAppError('Файл не найден')
      }
      /* Nobody keeps the way: the address it leads to is good for minutes, and a player asks again as it seeks. */
      event.res.headers.set('cache-control', 'no-store')
      const contentDisposition = dispositionOf(file.name, file.type)
      return redirect(storage.presignRead(file.key, { expiresIn: READ_SECONDS, contentDisposition }), 302)
    }),

    inbox: allowed(answers, async (event) =>
      inboxPage(db, people, parsed(inboxQuery, Object.fromEntries(event.url.searchParams))),
    ),

    take: allowed(answers, async (event) => {
      assertOwn(event)
      const message = idOf(event)
      const taken = await takeMessage(db, message)
      if (taken) {
        await announce(db, [{ id: message, path: taken.path, what: 'message', state: 'taken' }])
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
        await announce(db, [{ id: message, path: change.path, what: 'reply', state: 'done' }])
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
