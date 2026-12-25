/* BETTER AUTH SESSIONS over the project's table: list, revocation by `id` and the end of a user.
   The token does not leave the server: the browser names an `id`, and only `onEnded` on the server
   gets the token. Rows are deleted with our own query, bypassing Better Auth, so its `session.delete`
   hooks do not fire here: everything that must happen after a session ends goes into `onEnded`. */

import {
  type AnyRelations,
  type InferSelectModel,
  type SQL,
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  ne,
  or,
} from 'drizzle-orm'
import type { AnyPgColumn, PgAsyncDatabase, PgQueryResultHKT, PgTable } from 'drizzle-orm/pg-core'

import { forbiddenAppError, notFoundAppError, unauthorizedAppError } from '../errors/server.ts'
import { fits } from '../lists/columns.ts'

/** Better Auth `session` table: keys are Better Auth field names, the other columns are the project's. */
export type SessionTable = PgTable & {
  id: AnyPgColumn<{ data: string; notNull: true }>
  userId: AnyPgColumn<{ data: string; notNull: true }>
  token: AnyPgColumn<{ data: string; notNull: true }>
  /** Present with the admin plugin; without it there are no «sign in as» sign-ins. */
  impersonatedBy?: AnyPgColumn<{ data: string }>
  expiresAt: AnyPgColumn<{ data: Date }>
  createdAt: AnyPgColumn<{ data: Date }>
  updatedAt: AnyPgColumn<{ data: Date }>
}

/** The project's drizzle instance. */
export type SessionDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'select' | 'delete' | 'transaction'>

export interface EndedSession {
  id: string
  token: string
  /** Whose row it is. For a «sign in as» sign-in it is the one signed in as, not the one who signed in. */
  userId: string
}

export interface EndedSessions {
  /** Whom the action is on. */
  userId: string
  /** Deleted rows. In `endUser` and `endImpersonated` it can be empty: the cascade has already removed all, or only the role changed. */
  sessions: EndedSession[]
}

export interface SessionsOptions<TTable extends SessionTable> {
  db: SessionDatabase
  table: TTable
  /** After the rows are deleted: a frame to the tabs and closing their sockets. */
  onEnded: (ended: EndedSessions) => unknown
  /** Show a person the administrator's "as them" sign-ins and let the person revoke them. */
  showImpersonated?: boolean
}

/** Table row without the token. */
export type ListedSession<TTable extends SessionTable> = Omit<InferSelectModel<TTable>, 'token'> & { current: boolean }

/** The session the request is made from: `event.context.session` as is. */
export interface CurrentSession {
  id: string
  /** Who signed in "as this person"; absent means an ordinary sign-in. */
  impersonatedBy?: string | null | undefined
}

/**
 * Under an "as" sign-in the person's own things (name, photo, devices) are read-only:
 * the administrator sees through their eyes and does not decide for them.
 * `revoke` and `revokeOthers` check this themselves; put it as the first line of the name and photo endpoints.
 */
export function assertOwnVisit({ impersonatedBy }: Pick<CurrentSession, 'impersonatedBy'>): void {
  if (typeof impersonatedBy !== 'string') return
  throw forbiddenAppError('Вы вошли как этот человек: имя, фото и устройства меняет только он сам')
}

export function createSessions<TTable extends SessionTable>({
  db,
  table,
  onEnded,
  showImpersonated = false,
}: SessionsOptions<TTable>) {
  const { impersonatedBy } = table
  const isOwn = impersonatedBy && isNull(impersonatedBy)
  /* What the person sees in the list is what they can revoke: an "as" sign-in hidden from them does not exist for them. */
  const visible = showImpersonated ? undefined : isOwn
  /* The condition is mandatory: without it `delete` would wipe the whole table. */
  const remove = (executor: Pick<SessionDatabase, 'delete'>, where: SQL): Promise<EndedSession[]> =>
    executor.delete(table).where(where).returning({ id: table.id, token: table.token, userId: table.userId })

  const openedBy = (userId: string) => impersonatedBy && eq(impersonatedBy, userId)
  const removeOpenedBy = async (executor: Pick<SessionDatabase, 'delete'>, userId: string): Promise<EndedSession[]> => {
    const opened = openedBy(userId)
    return opened === undefined ? [] : remove(executor, opened)
  }

  /* A session read may come from the cookie cache, and an ended one still passes the endpoint wrapper for minutes: without this check
     another tab that the person has already kicked out would end their live sessions. */
  async function requireAlive(
    executor: Pick<SessionDatabase, 'select'>,
    user: { id: string },
    current: CurrentSession,
  ): Promise<void> {
    const alive = await executor
      .select({ id: table.id })
      .from<PgTable>(table)
      .where(and(eq(table.id, current.id), eq(table.userId, user.id), gt(table.expiresAt, new Date())))
    if (alive.length === 0) throw unauthorizedAppError()
  }

  return {
    /** The person's active sessions, newest first; `current` is the one the request comes from. */
    async list(user: { id: string }, current: CurrentSession): Promise<ListedSession<TTable>[]> {
      const rows = await db
        .select()
        .from<PgTable>(table)
        .where(and(eq(table.userId, user.id), visible, gt(table.expiresAt, new Date())))
        .orderBy(desc(table.updatedAt), desc(table.createdAt))
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- drizzle infers no row for a generic table; this is it */
      return (rows as Array<InferSelectModel<TTable> & { id: string; token: string }>).map(
        ({ token: _token, ...row }) => Object.assign(row, { current: row.id === current.id }),
      )
    },

    /** Revokes one own session. Another's, hidden, revoked: 404; `current` already ended: 401; `current` is an «как» sign-in: 403. */
    async revoke(user: { id: string }, current: CurrentSession, id: string): Promise<void> {
      assertOwnVisit(current)
      await requireAlive(db, user, current)
      /* `id` comes from the URL, and Postgres will not compare a value that is invalid for the column (`uuid`):
         it rejects it with an error, that is, a 500. */
      const sessions = !fits(table.id, id)
        ? []
        : await db.transaction(async (tx) => {
            const own = await remove(tx, and(eq(table.id, id), eq(table.userId, user.id), visible)!)
            /* The database does not know from which session an "as" sign-in was opened: the row holds only who signed in
               (`impersonatedBy`), and the link to their session is in their browser's cookie. So revoking one's own
               session ends all "as" sign-ins opened by this person. */
            return own.length === 0 ? own : [...own, ...(await removeOpenedBy(tx, user.id))]
          })
      if (sessions.length === 0) throw notFoundAppError('Сессия не найдена')
      await onEnded({ userId: user.id, sessions })
    },

    /** "Sign out on other devices": everything in the list except `current`, plus the "as" sign-ins opened
     * by this person. Refusals as in `revoke`. */
    async revokeOthers(user: { id: string }, current: CurrentSession): Promise<void> {
      assertOwnVisit(current)
      await requireAlive(db, user, current)
      const others = or(and(eq(table.userId, user.id), visible), openedBy(user.id))
      const sessions = await remove(db, and(ne(table.id, current.id), others)!)
      if (sessions.length > 0) await onEnded({ userId: user.id, sessions })
    },

    /** Ban, deletion: all of the person's sessions and the "as" sign-ins they opened themselves. */
    async endUser(userId: string): Promise<void> {
      const sessions = await remove(db, or(eq(table.userId, userId), openedBy(userId))!)
      await onEnded({ userId, sessions })
    },

    /** Role change: one's own sessions stay, while "as" sign-ins end: the right to them came from the previous role. */
    async endImpersonated(userId: string): Promise<void> {
      const sessions = await removeOpenedBy(db, userId)
      await onEnded({ userId, sessions })
    },

    /** Device limit: keeps the person's `keep` newest sign-ins. Does not count or touch "as" sign-ins. */
    async evictOldest(userId: string, keep: number): Promise<void> {
      const excess = db
        .select({ id: table.id })
        .from<PgTable>(table)
        .where(and(eq(table.userId, userId), isOwn, gt(table.expiresAt, new Date())))
        .orderBy(desc(table.createdAt), desc(table.id))
        .offset(keep)
      const sessions = await remove(db, inArray(table.id, excess))
      if (sessions.length > 0) await onEnded({ userId, sessions })
    },
  }
}
