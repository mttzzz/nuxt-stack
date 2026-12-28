/* THE PARTS OF THE PACKAGE: the routes of `/avatars`, `/realtime`, `/telegram/link` and `/voice` as the walk calls them, so that a project writes nothing about them —
   whose record stands in an address, a body the route takes, what the part itself leaves open. Every route of a part stands here: the type
   check asks for it, and the walk's test of the parts asks for a valid request to it. */
import type { SQL } from 'bun'

import { ROUTES as AVATAR_ROUTES, type RouteName as AvatarRoute } from '../../avatars/route-table.ts'
import { AVATAR_ROUTE } from '../../avatars/types.ts'
import { isFields } from '../../errors/fields.ts'
import {
  REALTIME_ROUTE,
  ROUTES as REALTIME_ROUTES,
  type RouteName as RealtimeRoute,
} from '../../realtime/route-table.ts'
import { ROUTES as TELEGRAM_ROUTES, type RouteName as TelegramRoute } from '../../telegram/link/route-table.ts'
import { TELEGRAM_ROUTE } from '../../telegram/link/types.ts'
import { ROUTES as VOICE_ROUTES, type RouteName as VoiceRoute } from '../../voice/route-table.ts'
import type { Answer } from './body.ts'
import { type AccessRecords, recordsOf } from './records.ts'
import { type ApiRoute, keyOf } from './routes.ts'

export interface PartRoute {
  /** Records of the path by the name of the parameter, in place of the ones found by name. */
  records?: Readonly<Record<string, AccessRecords | undefined>>
  /** A body the route takes. It holds no record of the project: none of its fields is swapped or probed. */
  body?: unknown
  /** Why the route is not called. */
  skip?: string
  /** Roles the part itself lets to anyone's record. */
  readers?: ReadonlySet<string>
  /** Signed-in people whose ids its answers carry by design. */
  authors?: ReadonlySet<string>
}

interface Context {
  sql: SQL
  /** Role → the id of its person. */
  ids: Readonly<Record<string, string>>
  /** The records of people: those of `user`, else of the first kind with one's own and another's people. */
  people: AccessRecords | undefined
  ask: (role: string, address: string) => Promise<Answer>
  /** Role → a mark that stands in an address → the id of that role's own record. */
  own: Map<string, ReadonlyMap<string, string>>
}

/* The smallest PNG: `/avatars` makes its copies of it. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
/* A picture of the walk's own. A copy is addressed by its content, and any content does for a read. */
const PICTURE_HASH = 'ac'.repeat(32)

async function avatars({ sql, people }: Context): Promise<Record<AvatarRoute, PartRoute>> {
  await sql`
    insert into nuxt_stack_avatars.images (hash, small, large)
    values (${PICTURE_HASH}, decode(${PNG}, 'base64'), decode(${PNG}, 'base64')) on conflict do nothing`
  const picture = new Blob([Buffer.from(PNG, 'base64')], { type: 'image/png' })
  const somebody = { owner: people }
  return {
    /* Every signed-in person sees every picture, so one stands for all. */
    file: { records: { file: { own: `${PICTURE_HASH}.webp` } } },
    upload: { body: picture },
    remove: {},
    uploadOf: { records: somebody, body: picture },
    removeOf: { records: somebody },
  }
}

/* Stand in an address for the message and the file of the person who asks. */
const OWN_MESSAGE = '__own_message__'
const OWN_FILE = '__own_file__'
/* Nobody of the project's: what this person wrote is another's to every role. */
const STRANGER = 'nuxt-stack-stranger'
/* The first id of what is seeded, far above what the sequences give during a run. */
const SEEDED = 1_900_000_000
/* A version no news file has: the window of its launch opens for nobody. */
const NO_VERSION = '2000.01.01-1'

/* The newest entry of `GET /api/voice/news`. */
function latestOf({ json }: Answer): string | undefined {
  const [first] = isFields(json) && Array.isArray(json.data) ? json.data : []
  return isFields(first) && typeof first.version === 'string' ? first.version : undefined
}

async function voice({ sql, ids, ask, own }: Context): Promise<Record<VoiceRoute, PartRoute>> {
  const roles = Object.keys(ids)
  /* Who answers is the project's ability, so the server is asked; and it is asked for a version the news of the build have. */
  const team = new Set<string>()
  let version = NO_VERSION
  for (const role of roles) {
    if ((await ask(role, '/api/voice/inbox')).status === 200) team.add(role)
    if (version === NO_VERSION) version = latestOf(await ask(role, '/api/voice/news')) ?? NO_VERSION
  }

  /* One launch may be open, and it has to be ours to withdraw. */
  await sql`update nuxt_stack_voice.announcements set ended_at = now(), end_reason = 'replaced' where ended_at is null`
  await sql`
    insert into nuxt_stack_voice.announcements (id, version, expires_at)
    values (${SEEDED}, ${NO_VERSION}, now() + interval '1 day')`
  /* A message with a file of the stranger, and of the person of each role. */
  for (const [index, person] of [STRANGER, ...Object.values(ids)].entries()) {
    const message = SEEDED + index
    const file = `nuxt-stack-file-${index}`
    await sql`insert into nuxt_stack_voice.messages (id, person, text) values (${message}, ${person}, 'Access table')`
    await sql`
      insert into nuxt_stack_voice.files (id, message_id, key, name, type, size)
      values (${file}, ${message}, ${`nuxt-stack/access-table/${index}`}, 'access-table.txt', 'text/plain', 1)`
    const role = roles[index - 1]
    if (role !== undefined)
      own.set(
        role,
        new Map([
          [OWN_MESSAGE, String(message)],
          [OWN_FILE, file],
        ]),
      )
  }

  const stranger = String(SEEDED)
  /* Whoever answers answers every message and the team shares the launches: there is nothing of one's own among them. */
  const anyones = { id: { own: stranger } }
  return {
    summary: {},
    news: {},
    seen: { body: { version } },
    messages: {},
    send: { body: { text: 'Access table', page: 'Access table', path: '/', context: [], files: [] } },
    reply: { records: { id: { own: OWN_MESSAGE, foreign: stranger } }, body: { text: 'Access table', files: [] } },
    read: { body: { replies: [] } },
    ticket: { body: { name: 'access-table.txt', type: 'text/plain', size: 1 } },
    relay: { skip: 'takes only an upload its caller has just got a ticket for: the tests of `/voice` cover it' },
    file: { records: { id: { own: OWN_FILE, foreign: 'nuxt-stack-file-0' } }, readers: team },
    inbox: {},
    take: { records: anyones },
    answer: { records: anyones, body: { text: 'Access table' } },
    done: { records: anyones, body: { version } },
    launches: {},
    launch: { body: { version } },
    withdraw: { records: anyones },
    shown: { records: anyones },
  }
}

/* Numbers no chat has: a stand whose bot could send would reach nobody. */
const NOBODY_CHAT = -1_900_000_000_000

async function telegram({ sql, ids }: Context): Promise<Record<TelegramRoute, PartRoute>> {
  /* A chat of the person of each role: the trial and the disconnection are of one's own. */
  for (const [index, person] of Object.values(ids).entries()) {
    await sql`
      insert into nuxt_stack_telegram.links (person, chat) values (${person}, ${String(NOBODY_CHAT - index)})
      on conflict do nothing`
  }
  return {
    state: {},
    disconnect: {},
    invite: {},
    trial: {},
    webhook: { skip: 'Telegram alone calls it, with a secret header: the tests of `/telegram/link` cover it' },
  }
}

const realtime = async (): Promise<Record<RealtimeRoute, PartRoute>> => ({
  token: {},
  item: {
    skip: 'whose records may be joined is said by `items` of the project: a body of its own in `bodies`, and a test of the rule',
  },
})

const PARTS: readonly {
  /** None: the part keeps nothing in the database. */
  schema?: string
  prefix: string
  routes: readonly (readonly [method: string, path: string, name: string])[]
  describe: (context: Context) => Promise<Readonly<Record<string, PartRoute>>>
  namesAuthors?: boolean
}[] = [
  { prefix: REALTIME_ROUTE, routes: REALTIME_ROUTES, describe: realtime },
  { schema: 'nuxt_stack_avatars', prefix: AVATAR_ROUTE, routes: AVATAR_ROUTES, describe: avatars },
  { schema: 'nuxt_stack_telegram', prefix: TELEGRAM_ROUTE, routes: TELEGRAM_ROUTES, describe: telegram },
  /* Its answers name who wrote each message, the seeded ones of the signed-in too. */
  { schema: 'nuxt_stack_voice', prefix: '/api/voice', routes: VOICE_ROUTES, describe: voice, namesAuthors: true },
]

/** What the walk knows of the routes of the package's parts that are in this build, with their records put into the database. */
export async function openParts({
  sql,
  routes,
  ids,
  records,
  persons,
  ask,
}: Pick<Context, 'sql' | 'ids' | 'ask'> & {
  routes: readonly ApiRoute[]
  records: Readonly<Record<string, string | AccessRecords>>
  persons: ReadonlySet<string | undefined>
}) {
  const people = [records.user, ...Object.values(records)]
    .flatMap((kind) => (kind === undefined ? [] : [recordsOf(kind)]))
    .find(({ own, foreign }) => persons.has(own) && persons.has(foreign))
  const built = new Set(routes.map(keyOf))
  const own: Context['own'] = new Map()
  const known = new Map<string, PartRoute>()
  for (const { schema, prefix, routes: table, describe, namesAuthors } of PARTS) {
    const keys = table.map(([method, path, name]) => [`${method} ${prefix}${path}`, name] as const)
    /* A project may have routes of its own at some of these paths: a part is all of them, and its schema. */
    if (!keys.every(([key]) => built.has(key))) continue
    if (schema !== undefined) {
      const installed: unknown[] = await sql`select from pg_namespace where nspname = ${schema}`
      if (installed.length === 0) continue
    }
    const described = await describe({ sql, ids, people, ask, own })
    const authors = namesAuthors ? new Set(Object.values(ids)) : undefined
    for (const [key, name] of keys) known.set(key, { ...described[name], ...(authors && { authors }) })
  }
  return {
    of: (route: ApiRoute): PartRoute | undefined => known.get(keyOf(route)),
    /** The address with one's own record put in for the role that asks. A guest has none, and a part asks them to sign in first. */
    addressFor: (role: string, address: string): string =>
      [...(own.get(role) ?? [])].reduce((rest, [mark, id]) => rest.replaceAll(mark, id), address),
  }
}
