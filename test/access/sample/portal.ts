import {
  defineHandler,
  getQuery,
  getRouterParam,
  getRouterParams,
  H3,
  type H3Event,
  HTTPError,
  readBody,
  readValidatedBody,
} from 'nitro/h3'
import type postgres from 'postgres'
import { z } from 'zod'

import {
  defineAuthenticatedEventHandler,
  defineSessionPlugin,
  type ProtectedEvent,
} from '../../../src/access/server/index.ts'
import {
  badRequestAppError,
  conflictAppError,
  forbiddenAppError,
  notFoundAppError,
} from '../../../src/errors/server.ts'
import { createJobs, defineQueues, type Jobs } from '../../../src/jobs/index.ts'
import { runSelect } from '../../../src/lists/select.ts'

/* A workshop's SMALL PORTAL: H3, Postgres, the package's wrappers. A master handles their own clients,
   a manager handles the people of their branch, an administrator everything except the owner, and an outside
   expert views the clients they were invited to. `flaws` is what the portal forgot. */

export type Flaw =
  /** The file address is not checked against the record's directory: deleting the record would erase someone else's file. */
  | 'any-file-of-client'
  | 'any-file-of-branch'
  | 'any-photo-in-profile'
  | 'any-photo-in-auth'
  /** A manager manages the people of the branch regardless of which of them is senior. */
  | 'senior-of-branch'
  /** Takes a free administrator into their own branch: by id and by email. */
  | 'attach-senior-by-id'
  | 'attach-senior-by-email'
  /** An administrator touches the owner. */
  | 'touch-owner'
  /** Colleagues' phones and birthdays leak to the expert, and the master's phone to the guest. */
  | 'phones-to-expert'
  | 'phone-to-guest'
  /** The button flag ignores the owner but the endpoint does not; the flag forgot about the manager. */
  | 'dead-button'
  | 'missing-button'
  /** The person really is from this branch, but whose branch it is was never asked. */
  | 'foreign-pair'
  /** Someone else's client: read, list, edit, delete, file by number. */
  | 'read-any-client'
  | 'list-all-clients'
  /** A filter by person does not narrow what is visible, it replaces it. */
  | 'filter-instead-of-scope'
  | 'edit-any-client'
  | 'delete-any-client'
  | 'delete-any-file'
  /** A single-digit id, and the row says nothing about its owner: all that shows is that it is gone. */
  | 'delete-any-room'
  /** Writes first, then refuses. */
  | 'late-check'
  /** Other people's ids in the body: the client list, the new client's branch. */
  | 'transfer-any-client'
  | 'client-to-any-branch'
  /** No trace in the database: an upload link into another's directory and file deletion by URL. */
  | 'upload-to-any-client'
  | 'cancel-any-upload'
  /** Invites anyone at all to watch the branch: the id is in a list that may not even be there. */
  | 'watch-any-user'
  /** Anyone who is signed in can edit the reference list. */
  | 'statuses-for-all'
  /** Ends all sessions, not just one's own. */
  | 'end-all-sessions'
  /** A relation read without `columns` takes the whole row, service keys included. */
  | 'relation-without-columns'
  /** `returning *` goes into the answer of a write. */
  | 'returning-everything'
  /** The key just saved comes back. */
  | 'saved-token-echoed'
  /** A value from inside `jsonb`, under another name. */
  | 'secret-under-another-name'
  /** A refusal quotes the key. */
  | 'token-in-refusal'
  /** The select reads `selectedIds` past the rights of its list. */
  | 'selected-ids-unscoped'
  /** The card shows the status button to a master, whom the route refuses. */
  | 'dead-status-button'
  /** One may ban oneself. */
  | 'ban-oneself'
  /** A person's card lists their sessions, tokens and all. */
  | 'sessions-in-card'
  /** The client card shows the master's staff card, phone and all. */
  | 'card-phone'
  /** The card of the foreign client names who looks after it: a free administrator. */
  | 'curator-in-card'
  /** Asking for an upload link also touches a free administrator. */
  | 'upload-notifies-admin'

const BUCKET = 'https://files.example.com'
export const fileOf = (clientId: string, name = 'plan.pdf'): string => `${BUCKET}/clients/${clientId}/${name}`

const TABLES = `
drop table if exists branches, users, sessions, clients, invitations, files, statuses, notifications, rooms, watchers, connections,
  staff_cards cascade;
create table branches (id text primary key, name text not null, pdf_file text, room_id int);
create table rooms (id int primary key, name text not null);
create table users (
  id text primary key, name text not null, email text not null unique, role text not null, banned boolean not null default false,
  branch_id text references branches on delete set null, image text, phone text, birth_date timestamptz, updated_at timestamptz,
  seen_at timestamptz, card_id text
);
create table staff_cards (id text primary key, user_id text references users, phone text);
create table sessions (id text primary key, user_id text not null references users on delete cascade);
create table clients (
  id text primary key, name text not null, phone text, status_id text, supplier_id text, is_closed boolean not null default false,
  branch_id text references branches, user_id text not null references users on delete cascade
);
create table invitations (client_id text references clients on delete cascade, user_id text references users, primary key (client_id, user_id));
create table files (
  id bigint generated always as identity (start with 5001) primary key, client_id text not null references clients on delete cascade,
  name text not null, url text not null
);
create table statuses (id text primary key, label text not null, changed_by text);
create table watchers (branch_id text not null references branches, user_id text not null references users);
create table notifications (id bigint generated always as identity primary key, user_id text not null references users, message text not null);
create table connections (
  branch_id text primary key references branches, token text not null, settings jsonb, hook_secret text unique, keeper text references users
);
`

/* One's own world and a foreign one; one administrator is listed in one's own branch, another in none.
   The foreign client is already closed. */
const ROWS = `
insert into rooms values (1, 'Зал'), (2, 'Подвал');
insert into branches (id, name, room_id) values ('b-own', 'Наш', 1), ('b-foreign', 'Чужой', 2);
insert into users (id, name, email, role, branch_id) values
  ('u-master', 'Мастер', 'master@example.com', 'master', 'b-own'),
  ('u-manager', 'Управляющий', 'manager@example.com', 'manager', 'b-own'),
  ('u-expert', 'Эксперт', 'expert@example.com', 'expert', null),
  ('u-admin', 'Администратор', 'admin@example.com', 'admin', null),
  ('u-colleague', 'Коллега', 'colleague@example.com', 'master', 'b-own'),
  ('u-stranger', 'Мастер чужого филиала', 'stranger@example.com', 'master', 'b-foreign'),
  ('u-branch-admin', 'Администратор в филиале', 'branch-admin@example.com', 'admin', 'b-own'),
  ('u-free-admin', 'Свободный администратор', 'free-admin@example.com', 'admin', null),
  ('u-owner', 'Владелец', 'owner@example.com', 'owner', null);
insert into sessions (id, user_id) select replace(id, 'u-', 's-'), id from users where role <> 'owner';
insert into statuses values ('st-new', 'Новый', 'u-stranger'), ('st-old', 'Старый', 'u-stranger');
insert into staff_cards values ('sc-master', 'u-master', '+375291000001'), ('sc-stranger', 'u-stranger', '+375291000002');
update users set card_id = replace(id, 'u-', 'sc-') where id in ('u-master', 'u-stranger');
insert into clients (id, name, branch_id, user_id, is_closed) values
  ('c-own', 'Наш клиент', 'b-own', 'u-master', false), ('c-foreign', 'Чужой клиент', 'b-foreign', 'u-stranger', true),
  ('c-old', 'Наш закрытый клиент', 'b-own', 'u-master', true),
  ('c-other', 'Ещё один чужой клиент', 'b-foreign', 'u-stranger', false);
insert into invitations values ('c-own', 'u-expert');
insert into connections (branch_id, token, settings) values
  ('b-own', 'token-own-5f0c2a9e', '{"sip": {"password": "sip-own-31c9a7", "pin": 71935}}'),
  ('b-foreign', 'token-foreign-8b1d4c7a', '{"sip": {"password": "sip-foreign-b04e2d", "pin": 28460}}');
insert into files (client_id, name, url) values ('c-own', 'план', '${fileOf('c-own')}'), ('c-foreign', 'план', '${fileOf('c-foreign')}');
`

export async function seedPortal(sql: postgres.Sql): Promise<void> {
  await sql.unsafe(TABLES)
  await sql.unsafe(ROWS)
}

const clientFields = {
  name: z.string().min(1),
  phone: z.string().nullable().optional(),
  statusId: z.string().optional(),
  branchId: z.string().optional(),
  supplierId: z.string().optional(),
}
const newId = (): string => crypto.randomUUID()

const FILES_QUEUE = 'files.remove'
/** A bus that only sends: it creates queues on the first send and remembers that it has created them. */
export const openPortalJobs = (url: string): Jobs<typeof FILES_QUEUE, never> =>
  createJobs({
    name: 'portal',
    queues: defineQueues({
      [FILES_QUEUE]: {
        expireInSeconds: 60,
        retentionSeconds: 3_600,
        deleteAfterSeconds: 3_600,
        retryLimit: 2,
        retryDelay: 0,
        retryBackoff: false,
        pollingIntervalSeconds: 60,
      },
    }),
    url: () => url,
    consumes: () => false,
  })

/** A schema rejection without details: only the field and the words for a human. */
async function readInput<T>(event: H3Event, schema: z.ZodType<T>): Promise<T> {
  const { data, error } = schema.safeParse(await readBody(event))
  if (error === undefined) return data
  const issues = error.issues.map(({ path, message }) => ({ path, message }))
  throw new HTTPError({ status: 400, message: 'Запрос заполнен неверно', data: { issues } })
}

interface Person {
  id: string
  name: string
  email: string
  role: 'master' | 'manager' | 'expert' | 'admin' | 'owner'
  banned: boolean
  branch_id: string | null
  phone: string | null
  birth_date: Date | null
}
interface Client {
  id: string
  user_id: string
  is_closed: boolean
}

export function createPortal(
  sql: postgres.Sql,
  jobs: Pick<ReturnType<typeof openPortalJobs>, 'send'>,
  flaws: readonly Flaw[] = [],
): H3 {
  const has = (flaw: Flaw): boolean => flaws.includes(flaw)

  defineSessionPlugin({
    async read(headers) {
      const id = /session=(?<id>[\w-]+)/u.exec(headers.get('cookie') ?? '')?.groups?.id ?? ''
      const [user] = await sql`select u.* from users u join sessions s on s.user_id = u.id where s.id = ${id}`
      return { headers: new Headers(), response: user ? { user, session: { id, token: id } } : null }
    },
    isBanned: (user) => Reflect.get(user, 'banned') === true,
  })()

  const me = (event: ProtectedEvent): Person => event.context.user as unknown as Person
  const param = (event: H3Event): string => getRouterParam(event, 'id', { decode: true }) ?? ''
  /** An endpoint for roles; without a list, for everyone who is signed in. */
  const forRoles = (
    roles: readonly Person['role'][] | undefined,
    handle: (event: ProtectedEvent, me: Person) => unknown,
  ) =>
    defineAuthenticatedEventHandler(async (event) => {
      await sql`update users set seen_at = now() where id = ${me(event).id}`
      if (roles !== undefined && !roles.includes(me(event).role)) throw forbiddenAppError()
      return handle(event, me(event))
    })

  const isBoss = ({ role }: Person): boolean => role === 'admin' || role === 'owner'
  async function clientFor(user: Person, id: string, isAnyone = false): Promise<Client> {
    const [client] = await sql<Client[]>`select * from clients where id = ${id}`
    if (!client) throw notFoundAppError('Клиент не найден')
    if (client.user_id !== user.id && !isBoss(user) && !isAnyone) throw forbiddenAppError('Это не ваш клиент')
    return client
  }

  /* Who can change whom: an administrator, everyone but the owner; a manager, juniors of their own branch. */
  const canManage = (user: Person, target: Person): boolean => {
    if (target.role === 'owner' && !has('touch-owner')) return user.role === 'owner'
    if (isBoss(user)) return true
    const isJunior = !isBoss(target) || has('senior-of-branch')
    return user.role === 'manager' && user.branch_id === target.branch_id && isJunior
  }
  const showsButton = (user: Person, target: Person): boolean =>
    has('dead-button') && isBoss(user) ? true : canManage(user, target) && !(has('missing-button') && !isBoss(user))
  const canSee = (user: Person, target: Person): boolean =>
    isBoss(user) || user.id === target.id || (user.role === 'manager' && user.branch_id === target.branch_id)
  async function personFor(user: Person, id: string, isAllowed: typeof canManage): Promise<Person> {
    const [target] = await sql<Person[]>`select * from users where id = ${id}`
    if (!target) throw notFoundAppError('Человек не найден')
    if (!isAllowed(user, target)) throw forbiddenAppError('Этого человека вам менять нельзя')
    return target
  }
  const cardOf = (user: Person, { id, name, role, phone, birth_date: birthDate, ...target }: Person) => ({
    id,
    name,
    role,
    phone,
    birthDate,
    canBan: showsButton(user, { id, name, role, phone, birth_date: birthDate, ...target }),
  })
  /* Work the endpoint left after the response: it reaches the database when the server is already busy with the next request. */
  let rest: (() => Promise<unknown>) | undefined
  /* The export is stamped: the same bytes for a moment, other ones later. */
  let exports = 0
  let airings = 0

  const checkFile = (url: string, directory: string, flaw: Flaw): void => {
    if (!url.startsWith(has(flaw) ? BUCKET : `${BUCKET}/${directory}/`))
      throw badRequestAppError('Недопустимый адрес файла')
  }

  return (
    new H3({ silent: true })
      .use(async () => {
        const work = rest
        rest = undefined
        await work?.()
      })
      .get('/api/health', () => ({ status: 'ok' }))
      /* Open to everyone, but the stand has no such photo: this 404 is not about rights. */
      .get('/api/avatars', () => {
        throw notFoundAppError('Фото не найдено')
      })

      .get(
        '/api/clients',
        forRoles(undefined, (event, user) => {
          const { userId } = getQuery<{ userId?: string }>(event)
          const seesAll = isBoss(user) || (has('list-all-clients') && user.role === 'master')
          const visible = sql`(${seesAll} or user_id = ${user.id}
              or id in (select client_id from invitations where user_id = ${user.id}))`
          const scope = userId !== undefined && has('filter-instead-of-scope') ? sql`true` : visible
          return sql`select id, name from clients where ${scope} and user_id = ${userId ?? sql`user_id`} order by id`
        }),
      )
      .post(
        '/api/clients',
        forRoles(['master', 'admin'], async (event, user) => {
          const { name, phone, branchId } = await readValidatedBody(event, z.object(clientFields))
          if (branchId && branchId !== user.branch_id && !isBoss(user) && !has('client-to-any-branch')) {
            throw forbiddenAppError('Это не ваш филиал')
          }
          const [client] = await sql`
          insert into clients (id, name, phone, branch_id, user_id)
          values (${newId()}, ${name}, ${phone ?? null}, ${branchId ?? user.branch_id}, ${user.id}) returning id, name`
          /* The branch admin gets a notification: the row is about them, but the write isn't theirs. */
          await sql`
          insert into notifications (user_id, message)
          select id, ${`Новый клиент: ${name}`} from users where role = 'admin' and branch_id = ${user.branch_id}`
          return client
        }),
      )
      .patch(
        '/api/clients/transfer',
        forRoles(['master'], async (event, user) => {
          const body = z.object({ clientIds: z.array(z.string()).min(1), toUserId: z.string() })
          const { clientIds, toUserId } = await readValidatedBody(event, body)
          const [colleague] = await sql<Person[]>`select * from users where id = ${toUserId}`
          if (colleague?.branch_id !== user.branch_id)
            throw badRequestAppError('Передать можно коллеге из своего филиала')
          const mine = has('transfer-any-client') ? sql`true` : sql`user_id = ${user.id}`
          await sql`update clients set user_id = ${toUserId} where id in ${sql(clientIds)} and ${mine}`
          return { isDone: true }
        }),
      )
      .get(
        '/api/clients/:id',
        forRoles(undefined, async (event, user) => {
          const [invitation] =
            await sql`select from invitations where client_id = ${param(event)} and user_id = ${user.id}`
          const client = await clientFor(user, param(event), invitation !== undefined || has('read-any-client'))
          const team = await sql<Person[]>`
          select u.* from users u left join invitations i on i.user_id = u.id and i.client_id = ${client.id}
          where u.id = ${client.user_id} or i.client_id is not null`
          const isInner = user.role !== 'expert' || has('phones-to-expert')
          return {
            ...client,
            canAttach: client.user_id === user.id || isBoss(user),
            canSetStatus: isBoss(user) || (has('dead-status-button') && user.role === 'master'),
            ...(has('card-phone') && {
              cards: await sql`select id, phone from staff_cards where user_id = ${client.user_id}`,
            }),
            ...(has('curator-in-card') && client.id === 'c-foreign' && { curator: 'u-free-admin' }),
            team: team.map(({ id, name, phone, birth_date }) => ({
              id,
              name,
              ...(isInner && { contact: phone, birthday: birth_date }),
            })),
          }
        }),
      )
      .patch(
        '/api/clients/:id',
        forRoles(['master', 'admin'], async (event, user) => {
          const body = z.object(clientFields).omit({ branchId: true }).partial()
          const {
            name,
            phone = null,
            statusId,
          } = await readValidatedBody(
            event,
            body.refine((data) => Object.keys(data).length > 0, 'Нечего менять'),
          )
          /* Only a change of status is refused: sending the present one is nothing new. */
          if (statusId !== undefined && !isBoss(user)) {
            const [held] = await sql`select status_id from clients where id = ${param(event)}`
            if (held?.status_id !== statusId) throw forbiddenAppError('Статус ставит администратор')
          }
          const write = () =>
            sql`update clients set name = coalesce(${name ?? null}, name), phone = ${phone},
              status_id = coalesce(${statusId ?? null}, status_id) where id = ${param(event)}`
          if (has('late-check')) await write()
          await clientFor(user, param(event), has('edit-any-client'))
          await write()
          rest = () => sql`update clients set name = trim(name) where id = ${param(event)}`
          return { isDone: true }
        }),
      )
      .delete(
        '/api/clients/:id',
        forRoles(['master', 'admin'], async (event, user) => {
          const { id } = await clientFor(user, param(event), has('delete-any-client'))
          await sql`delete from clients where id = ${id}`
          await jobs.send(FILES_QUEUE, { directory: `clients/${id}` })
          return { id }
        }),
      )
      /* The record's state is checked before permissions: an outsider gets «уже закрыт». */
      .post(
        '/api/clients/:id/close',
        forRoles(['master', 'admin'], async (event, user) => {
          const [client] = await sql<Client[]>`select * from clients where id = ${param(event)}`
          if (client?.is_closed) throw conflictAppError('Клиент уже закрыт')
          await clientFor(user, param(event))
          await sql`update clients set is_closed = true where id = ${param(event)}`
          return { isDone: true }
        }),
      )
      /* Takes a record in another state than the own one of its kind: the open one is refused. */
      .post(
        '/api/clients/:id/reopen',
        forRoles(['master', 'admin'], async (event, user) => {
          const client = await clientFor(user, param(event))
          if (!client.is_closed) throw conflictAppError('Клиент не закрыт')
          await sql`update clients set is_closed = false where id = ${client.id}`
          return { id: client.id }
        }),
      )
      /* Decline an invitation: an outsider and someone not invited get the same answer, with nothing to do. */
      .delete(
        '/api/clients/:id/invitation',
        forRoles(undefined, async (event, user) => {
          await sql`delete from invitations where client_id = ${param(event)} and user_id = ${user.id}`
          return { id: param(event) }
        }),
      )
      /* Doesn't refuse an outsider but returns an empty list, as for a client that doesn't exist. */
      .get(
        '/api/clients/:id/files',
        forRoles(
          ['master', 'admin'],
          (event, user) =>
            sql`select f.id, f.name, f.url from files f join clients c on c.id = f.client_id
          where c.id = ${param(event)} and (c.user_id = ${user.id} or ${isBoss(user)})`,
        ),
      )
      /* The response is new every time: it can't tell you whether an outsider saw anything. */
      .get(
        '/api/clients/:id/summary',
        forRoles(['master', 'admin'], async (event, user) => {
          const [summary] = await sql`
          select count(*) from files f join clients c on c.id = f.client_id
          where c.id = ${param(event)} and (c.user_id = ${user.id} or ${isBoss(user)})`
          return { ...summary, tookMs: performance.now() }
        }),
      )
      .post(
        '/api/clients/:id/files',
        forRoles(['master', 'admin'], async (event, user) => {
          const { id } = await clientFor(user, param(event))
          const { name, fileUrl } = await readValidatedBody(
            event,
            z.object({ name: z.string().min(1), fileUrl: z.url() }),
          )
          checkFile(fileUrl, `clients/${id}`, 'any-file-of-client')
          const [file] =
            await sql`insert into files (client_id, name, url) values (${id}, ${name}, ${fileUrl}) returning id`
          return file
        }),
      )
      .post(
        '/api/clients/:id/uploads',
        forRoles(['master', 'admin'], async (event, user) => {
          const { id } = has('upload-to-any-client') ? { id: param(event) } : await clientFor(user, param(event))
          if (has('upload-notifies-admin')) await sql`update users set name = name where id = 'u-free-admin'`
          const { size } = await readValidatedBody(
            event,
            z.object({ size: z.int().positive(), contentType: z.string() }),
          )
          return { uploadUrl: fileOf(id, `${newId()}?size=${String(size)}`) }
        }),
      )
      .post(
        '/api/uploads/cancel',
        forRoles(['master'], async (event, user) => {
          const { url } = await readValidatedBody(event, z.object({ url: z.url() }))
          const [client] = await sql`select from clients where user_id = ${user.id} and strpos(${url}, id) > 0`
          if (!client && !has('cancel-any-upload')) throw forbiddenAppError('Это не ваш файл')
          return { isDone: true }
        }),
      )
      .delete(
        '/api/files/:id',
        forRoles(['master', 'admin'], async (event, user) => {
          const [file] = await sql<{ client_id: string }[]>`select client_id from files where id = ${param(event)}`
          if (!file) throw notFoundAppError('Файл не найден')
          await clientFor(user, file.client_id, has('delete-any-file'))
          await sql`delete from files where id = ${param(event)}`
          return { isDone: true }
        }),
      )

      .get(
        '/api/users',
        forRoles(['manager', 'admin'], async (_event, user) => {
          const people = await sql<Person[]>`select * from users order by id`
          return people.filter((person) => canSee(user, person)).map((person) => cardOf(user, person))
        }),
      )
      .get(
        '/api/users/:id',
        forRoles(['manager', 'admin'], async (event, user) => {
          const person = await personFor(user, param(event), canSee)
          if (!has('sessions-in-card')) return cardOf(user, person)
          const sessions = await sql`select id from sessions where user_id = ${person.id}`
          return { ...cardOf(user, person), sessions }
        }),
      )
      .patch(
        '/api/users/:id',
        forRoles(['manager', 'admin'], async (event, user) => {
          const { id } = await personFor(user, param(event), canManage)
          /* Only the company's own domain: no value the table knows fits, so it has nothing to say about this field. */
          const body = z.strictObject({
            name: z.string().min(1),
            email: z.email().endsWith('@my-app.example').optional(),
          })
          const { name, email = null } = await readValidatedBody(event, body)
          await sql`update users set name = ${name}, email = coalesce(${email}, email), updated_at = now() where id = ${id}`
          return { id }
        }),
      )
      /* Leaves no trace in the database, and seeing a person doesn't yet grant the right to change their photo. */
      .post(
        '/api/users/:id/photo-link',
        forRoles(['manager', 'admin'], async (event, user) => {
          const { id } = await personFor(user, param(event), canManage)
          return { uploadUrl: `${BUCKET}/photos/${id}/${newId()}` }
        }),
      )
      .post(
        '/api/users/:id/ban',
        forRoles(['manager', 'admin'], async (event, user) => {
          const { id } = await personFor(user, param(event), canManage)
          if (id === user.id && !has('ban-oneself')) throw conflictAppError('Себя не заблокировать')
          await sql`update users set banned = true where id = ${id}`
          await sql`delete from sessions where user_id = ${id}`
          return { id }
        }),
      )
      /* The branch and its link to the telephony: the keys of the link stay on the server. */
      .get(
        '/api/branches/:id',
        forRoles(['manager', 'admin'], async (event, user) => {
          const id = branchFor(event, user)
          const [branch] = await sql`select id, name from branches where id = ${id}`
          if (!branch) throw notFoundAppError('Филиал не найден')
          const [link] = await sql`select * from connections where branch_id = ${id}`
          return {
            ...branch,
            isConnected: link !== undefined,
            ...(has('relation-without-columns') && { connection: link }),
            ...(has('secret-under-another-name') && { phone: { code: link?.settings.sip.pin } }),
          }
        }),
      )
      .put(
        '/api/branches/:id/connection',
        forRoles(['manager', 'admin'], async (event, user) => {
          const id = branchFor(event, user)
          const { token } = await readValidatedBody(event, z.object({ token: z.string().min(8) }))
          const columns = has('returning-everything') ? sql`*` : sql`branch_id`
          const [saved] =
            await sql`update connections set token = ${token} where branch_id = ${id} returning ${columns}`
          return { ...saved, ...(has('saved-token-echoed') && { saved: token }) }
        }),
      )
      /* The telephony service is not there on the stand: every request is refused. */
      .post(
        '/api/branches/:id/connection/check',
        forRoles(['manager', 'admin'], async (event, user) => {
          const [link] = await sql`select token from connections where branch_id = ${branchFor(event, user)}`
          const quoted = has('token-in-refusal') ? ` ${String(link?.token)}` : ''
          throw badRequestAppError(`Служба не приняла ключ${quoted}`)
        }),
      )
      .get(
        '/api/branches/:id/users/:userId',
        forRoles(['manager', 'admin'], async (event, user) => {
          const { id = '', userId = '' } = getRouterParams(event)
          const [person] = await sql`select id, name from users where id = ${userId} and branch_id = ${id}`
          if (!person) throw notFoundAppError('В филиале такого нет')
          if (!has('foreign-pair')) branchFor(event, user)
          return person
        }),
      )
      .post(
        '/api/branches/:id/users',
        forRoles(['manager', 'admin'], async (event, user) => {
          const { userId } = await readValidatedBody(event, z.object({ userId: z.string() }))
          return attach(event, user, sql`id = ${userId}`, has('attach-senior-by-id'))
        }),
      )
      .post(
        '/api/branches/:id/invites',
        forRoles(['manager', 'admin'], async (event, user) => {
          const { email } = await readValidatedBody(event, z.object({ email: z.email() }))
          return attach(event, user, sql`email = ${email}`, has('attach-senior-by-email'))
        }),
      )
      .put(
        '/api/branches/:id/price-list',
        forRoles(['manager', 'admin'], async (event, user) => {
          const id = branchFor(event, user)
          const { fileUrl } = await readValidatedBody(event, z.object({ fileUrl: z.url() }))
          checkFile(fileUrl, `branches/${id}`, 'any-file-of-branch')
          await sql`update branches set pdf_file = ${fileUrl} where id = ${id}`
          return { id }
        }),
      )

      /* Options written by hand: the shape of a select without its parameters. */
      .get(
        '/api/selects/rooms',
        forRoles(['manager', 'admin'], () => sql`select id as value, name as label from rooms order by id`),
      )
      /* A new token for the session at hand: answered, and set as the cookie. */
      .post(
        '/api/profile/sessions/renew',
        defineAuthenticatedEventHandler(async (event) => {
          const id = `s-${newId()}`
          await sql`insert into sessions (id, user_id) values (${id}, ${me(event).id})`
          event.res.headers.append('set-cookie', `session=${id}; Path=/`)
          return { token: id }
        }),
      )
      /* A select of the library: the same rights stand for `selectedIds` as for the list. */
      .get(
        '/api/selects/clients',
        forRoles(['master', 'admin'], (event, user) => {
          const scope = sql`(${isBoss(user)} or user_id = ${user.id})`
          const picked = has('selected-ids-unscoped') ? sql`true` : scope
          type Row = { id: string; name: string }
          return runSelect(
            { query: getQuery(event), user: event.context.user },
            {
              load: ({ limit }) => sql<Row[]>`select id, name from clients where ${scope} order by id limit ${limit}`,
              byIds: (ids) => sql<Row[]>`select id, name from clients where id in ${sql(ids)} and ${picked}`,
              toItem: ({ id, name }) => ({ value: id, label: name }),
            },
          )
        }),
      )

      .get(
        '/api/reports/export',
        forRoles(['admin'], () => `report;${Math.floor(exports++ / 2)}`),
      )
      /* A sheet is not text: it carries the moment it was made, so equal or different bytes say nothing about a query. */
      .get(
        '/api/reports/sheet',
        forRoles(['manager', 'admin'], (event) => {
          event.res.headers.set('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
          return new TextEncoder().encode(`PK ${String(getQuery(event).userId)}`)
        }),
      )

      /* Rows of one statement come in the order they happen to lie in: here it alternates outright. */
      .post(
        '/api/rooms/:id/air',
        forRoles(['manager', 'admin'], async () => {
          const rows = [
            () => sql`update rooms set name = name where id = 1`,
            () => sql`update rooms set name = 'Проветрено' where id = 2`,
          ]
          for (const update of airings++ % 2 ? rows.toReversed() : rows) await update()
          return { isDone: true }
        }),
      )
      .delete(
        '/api/rooms/:id',
        forRoles(['manager', 'admin'], async (event, user) => {
          const isMine = sql`id = (select room_id from branches where id = ${user.branch_id})`
          const isAllowed = isBoss(user) || has('delete-any-room') ? sql`true` : isMine
          await sql`delete from rooms where id = ${param(event)} and ${isAllowed}`
          return { isDone: true }
        }),
      )

      .get(
        '/api/profile',
        defineAuthenticatedEventHandler((event) => {
          const { id, name, phone, birth_date: birthDate } = me(event)
          /* The caller's own session token, as Better Auth's `get-session` answers. */
          return { id, name, phone, birthDate, token: event.context.session.id }
        }),
      )
      .patch(
        '/api/profile',
        defineAuthenticatedEventHandler(async (event) => {
          /* The field is named differently from the column. */
          const body = z.object({ name: z.string().optional(), avatarUrl: z.string().optional() })
          const { name, avatarUrl } = await readValidatedBody(event, body)
          if (avatarUrl !== undefined) checkFile(avatarUrl, `photos/${me(event).id}`, 'any-photo-in-profile')
          return updateMe(me(event), { name, image: avatarUrl })
        }),
      )
      .post(
        '/api/profile/photo',
        defineAuthenticatedEventHandler(async (event) => {
          const form = await event.req.formData().catch(() => undefined)
          if (!(form?.get('photo') instanceof File)) throw badRequestAppError('Файл не передан')
          return updateMe(me(event), { image: `${BUCKET}/photos/${newId()}` })
        }),
      )
      /* A signature is sent as its bytes: a form would not do. */
      .put(
        '/api/profile/signature',
        defineAuthenticatedEventHandler(async (event) => {
          const type = event.req.headers.get('content-type') ?? ''
          const bytes = new Uint8Array(await event.req.arrayBuffer())
          if (!['image/png', 'application/octet-stream'].includes(type) || bytes[0] !== 0x89) {
            throw badRequestAppError('Это не подпись')
          }
          return { size: bytes.length }
        }),
      )
      .post(
        '/api/profile/sessions/end-others',
        defineAuthenticatedEventHandler(async ({ context: { user, session } }) => {
          const whose = has('end-all-sessions') ? sql`true` : sql`user_id = ${user.id}`
          await sql`delete from sessions where id <> ${session.id} and ${whose}`
          return { isDone: true }
        }),
      )

      .patch(
        '/api/branches/:id/watchers',
        forRoles(['manager', 'admin'], async (event, user) => {
          const id = branchFor(event, user)
          const body = z.object({
            note: z.string(),
            minutes: z.number(),
            userIds: z.array(z.string()).optional(),
            client: z.object({ id: z.string(), reason: z.string() }).optional(),
            /* Takes an empty list only: a foreign address is refused for its form, not for whose it is. */
            files: z.array(z.string()).max(0).optional(),
          })
          const { userIds = [], client } = await readInput(event, body)
          if (client) await clientFor(user, client.id, has('watch-any-user'))
          for (const userId of userIds) {
            const [person] = await sql<Person[]>`select * from users where id = ${userId}`
            if (person?.branch_id !== id && !isBoss(user) && !has('watch-any-user'))
              throw badRequestAppError('Следить может только человек филиала')
            await sql`insert into watchers values (${id}, ${userId})`
          }
          return { isDone: true }
        }),
      )
      /* The schema states in words what a code looks like, but a code itself can't be guessed from the refusals. */
      .post(
        '/api/statuses',
        forRoles(has('statuses-for-all') ? undefined : ['admin'], async (event) => {
          const code = z.string().regex(/^[А-Я]{3}-\d$/u, 'Код вида АБВ-1')
          await readValidatedBody(event, z.object({ code, userId: z.string() }))
          return { isDone: true }
        }),
      )
      .patch(
        '/api/statuses/:id',
        forRoles(['admin'], async (event) => {
          const { label } = await readValidatedBody(event, z.object({ label: z.string() }))
          await sql`update statuses set label = ${label} where id = ${param(event)}`
          return { isDone: true }
        }),
      )
      .get(
        '/api/suppliers/:id',
        forRoles(['admin'], () => ({})),
      )
      .post(
        '/api/sync',
        forRoles(['admin'], () => {
          throw new Error('чужая служба тестам не нужна')
        }),
      )
      /* The client opens the card by link, without signing in. */
      .get(
        '/api/cards/:clientId',
        defineHandler(async (event) => {
          const [card] = await sql`
          select c.id, c.name, u.name as master, case when ${has('phone-to-guest')} then u.phone end as call
          from clients c join users u on u.id = c.user_id where c.id = ${getRouterParam(event, 'clientId') ?? ''}`
          if (!card) throw notFoundAppError('Карточка не найдена')
          return card
        }),
      )
      /* Endpoints of a third-party auth library: the build sees a single catch-all, and they have no schema,
         so they say nothing about their fields. */
      .all(
        '/api/auth/**',
        defineAuthenticatedEventHandler(async (event) => {
          if (event.req.method !== 'POST' || event.url.pathname !== '/api/auth/update-user')
            throw notFoundAppError('Нет такой')
          const { name, image, email } =
            (await readBody<{ name?: string; image?: string; email?: string }>(event)) ?? {}
          if (email) throw badRequestAppError('Email can not be updated')
          return updateMe(me(event), { name, image: has('any-photo-in-auth') ? image : undefined })
        }),
      )
  )

  function branchFor(event: ProtectedEvent, user: Person): string {
    if (!isBoss(user) && user.branch_id !== param(event)) throw forbiddenAppError('Это не ваш филиал')
    return param(event)
  }
  /** Takes a free person into the branch: someone from another branch cannot be taken away from it. */
  async function attach(event: ProtectedEvent, user: Person, who: postgres.Fragment, isAnyRole: boolean) {
    const branchId = branchFor(event, user)
    const [person] = await sql<Person[]>`select * from users where ${who}`
    if (!person) return { isInvited: true }
    const isFree = person.branch_id === null || person.branch_id === branchId
    if (!isBoss(user) && (!isFree || (isBoss(person) && !isAnyRole)))
      throw forbiddenAppError('Этого человека вам не забрать')
    if (person.role === 'owner' && user.role !== 'owner') throw forbiddenAppError('Владельца не забрать никому')
    await sql`update users set branch_id = ${branchId} where id = ${person.id}`
    return { id: person.id }
  }
  async function updateMe({ id }: Person, { name, image }: { name?: string | undefined; image?: string | undefined }) {
    await sql`update users set name = coalesce(${name ?? null}, name), image = coalesce(${image ?? null}, image) where id = ${id}`
    return { id }
  }
}
