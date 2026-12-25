/* СЕССИИ BETTER AUTH по таблице проекта: список, отзыв по `id` и конец пользователя. Токен наружу не уходит: браузер называет `id`, а
   токен получает только `onEnded` на сервере. Строки удаляются своим запросом, мимо Better Auth, поэтому его хуки `session.delete` здесь
   не срабатывают: всё, что должно случиться после конца сессии, — в `onEnded`. */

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

/** Таблица `session` Better Auth: ключи — имена полей Better Auth, остальные колонки — проекта. */
export type SessionTable = PgTable & {
  id: AnyPgColumn<{ data: string; notNull: true }>
  userId: AnyPgColumn<{ data: string; notNull: true }>
  token: AnyPgColumn<{ data: string; notNull: true }>
  /** Есть с плагином admin; без него входов «как» не бывает. */
  impersonatedBy?: AnyPgColumn<{ data: string }>
  expiresAt: AnyPgColumn<{ data: Date }>
  createdAt: AnyPgColumn<{ data: Date }>
  updatedAt: AnyPgColumn<{ data: Date }>
}

/** Экземпляр drizzle проекта. */
export type SessionDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'select' | 'delete' | 'transaction'>

export interface EndedSession {
  id: string
  token: string
  /** Чья строка. У входа «как» это тот, под кем вошли, а не тот, кто вошёл. */
  userId: string
}

export interface EndedSessions {
  /** Над кем действие. */
  userId: string
  /** Удалённые строки. У `endUser` и `endImpersonated` бывает пустой: каскад уже всё снёс или сменилась только роль. */
  sessions: EndedSession[]
}

export interface SessionsOptions<TTable extends SessionTable> {
  db: SessionDatabase
  table: TTable
  /** После удаления строк: кадр вкладкам и закрытие их сокетов. */
  onEnded: (ended: EndedSessions) => unknown
  /** Показывать человеку входы администратора «как он» и давать их отзывать. */
  showImpersonated?: boolean
}

/** Строка таблицы без токена. */
export type ListedSession<TTable extends SessionTable> = Omit<InferSelectModel<TTable>, 'token'> & { current: boolean }

/** Сессия, из которой спрашивают, — `event.context.session` как есть. */
export interface CurrentSession {
  id: string
  /** Кто вошёл «как этот человек»; нет — обычный вход. */
  impersonatedBy?: string | null | undefined
}

/**
 * Под входом «как» личное человека — имя, фото, устройства — только читается: администратор смотрит его глазами, а не решает за него.
 * `revoke` и `revokeOthers` проверяют это сами; первой строкой поставьте её в ручки имени и фото.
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
  /* Что человек видит в списке, то он и отзывает: скрытый от него вход «как» для него не существует. */
  const visible = showImpersonated ? undefined : isOwn
  /* Условие обязательно: без него `delete` снёс бы всю таблицу. */
  const remove = (executor: Pick<SessionDatabase, 'delete'>, where: SQL): Promise<EndedSession[]> =>
    executor.delete(table).where(where).returning({ id: table.id, token: table.token, userId: table.userId })

  const openedBy = (userId: string) => impersonatedBy && eq(impersonatedBy, userId)
  const removeOpenedBy = async (executor: Pick<SessionDatabase, 'delete'>, userId: string): Promise<EndedSession[]> => {
    const opened = openedBy(userId)
    return opened === undefined ? [] : remove(executor, opened)
  }

  /* Чтение сессии бывает из cookie-кеша, и завершённая ещё минуты проходит обёртку ручки: без этой проверки чужая вкладка, которую человек
     уже выгнал, завершила бы его живые сессии. */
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
    /** Действующие сессии человека, свежие первыми; `current` — та, из которой спрашивают. */
    async list(user: { id: string }, current: CurrentSession): Promise<ListedSession<TTable>[]> {
      const rows = await db
        .select()
        .from<PgTable>(table)
        .where(and(eq(table.userId, user.id), visible, gt(table.expiresAt, new Date())))
        .orderBy(desc(table.updatedAt), desc(table.createdAt))
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- для обобщённой таблицы drizzle строку не выводит, а это она */
      return (rows as Array<InferSelectModel<TTable> & { id: string; token: string }>).map(
        ({ token: _token, ...row }) => Object.assign(row, { current: row.id === current.id }),
      )
    },

    /** Отзыв одной своей сессии. Чужая, скрытая и уже отозванная — 404; сама `current` уже завершена — 401; `current` — вход «как» — 403. */
    async revoke(user: { id: string }, current: CurrentSession, id: string): Promise<void> {
      assertOwnVisit(current)
      await requireAlive(db, user, current)
      /* `id` приходит из адреса, а негодный для колонки (`uuid`) Postgres не сравнит, а отвергнет ошибкой, то есть 500. */
      const sessions = !fits(table.id, id)
        ? []
        : await db.transaction(async (tx) => {
            const own = await remove(tx, and(eq(table.id, id), eq(table.userId, user.id), visible)!)
            /* Из какой сессии открыт вход «как», база не знает: в строке только кто вошёл (`impersonatedBy`), а связь с его сессией
               лежит в cookie его браузера. Поэтому отзыв своей сессии кончает все входы «как», открытые этим человеком. */
            return own.length === 0 ? own : [...own, ...(await removeOpenedBy(tx, user.id))]
          })
      if (sessions.length === 0) throw notFoundAppError('Сессия не найдена')
      await onEnded({ userId: user.id, sessions })
    },

    /** «Выйти на других устройствах»: всё из списка, кроме `current`, и входы «как», открытые этим человеком. Отказы — как у `revoke`. */
    async revokeOthers(user: { id: string }, current: CurrentSession): Promise<void> {
      assertOwnVisit(current)
      await requireAlive(db, user, current)
      const others = or(and(eq(table.userId, user.id), visible), openedBy(user.id))
      const sessions = await remove(db, and(ne(table.id, current.id), others)!)
      if (sessions.length > 0) await onEnded({ userId: user.id, sessions })
    },

    /** Бан, удаление: все сессии человека и входы «как», открытые им самим. */
    async endUser(userId: string): Promise<void> {
      const sessions = await remove(db, or(eq(table.userId, userId), openedBy(userId))!)
      await onEnded({ userId, sessions })
    },

    /** Смена роли: свои сессии остаются, а входы «как» кончаются — право на них дала прежняя роль. */
    async endImpersonated(userId: string): Promise<void> {
      const sessions = await removeOpenedBy(db, userId)
      await onEnded({ userId, sessions })
    },

    /** Потолок устройств: оставляет `keep` самых новых входов человека. Входы «как» не считает и не трогает. */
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
