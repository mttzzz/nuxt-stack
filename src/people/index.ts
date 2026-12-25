/* КОГО ИЗ ЛЮДЕЙ МОЖНО МЕНЯТЬ — одно правило на сервер и кнопки. Кто вообще управляет людьми, решает право ручки, а здесь — можно ли этого
   человека. Без Better Auth, базы, Vue и `nitro/h3`: файл едет и во вкладку. */

import { isBanned } from './banned.ts'

export type PeopleAction =
  | 'rename'
  /** Отдельно от имени: код входа уйдёт на новый адрес. */
  | 'email'
  | 'ban'
  | 'unban'
  | 'remove'
  | 'role'
  /** Вход «как» этот человек. */
  | 'impersonate'
  | 'create'

/** Не ниже ли `me`, чем `other`. `Rank` — поля человека, по которым это видно. */
export type Outranks<Rank> = (me: Rank, other: Rank) => boolean

/** Кого заводят: `id` у него ещё нет. */
export type Newcomer<Rank> = Rank & {
  id?: string
  email?: string | null | undefined
  banned?: boolean | null | undefined
  banExpires?: Date | string | null | undefined
}
/** Строка человека из таблицы портала. */
export type Person<Rank> = Newcomer<Rank> & { id: string }

/** Кто действует: `event.context` на сервере, `data` из `useSession()` во вкладке. */
export interface Actor<Rank> {
  user: Person<Rank>
  /** Обязательна: из входа «как» собой считается и тот, кто вошёл на самом деле. */
  session: { id: string; impersonatedBy?: string | null | undefined }
}

/* Всё, на что смотрит правило, у цели обязано быть прочитано: без роли старший сошёл бы за младшего. */
type Target<Rank, Action> = Required<Rank> & (Action extends 'create' ? Newcomer<Rank> : Person<Rank>)

/** Каким человек станет: по нему самому не видно, что ему дают роль старше вашей. */
interface Changes<Rank> {
  role: Required<Rank>
  email: { email: string }
}
type Change<Rank, Action> = Action extends keyof Changes<Rank> ? [next: Changes<Rank>[Action]] : []

export interface PeoplePolicy<Rank> {
  /** Можно ли. Для роли и почты без `next` — можно ли их менять вообще: показывать ли поле. */
  can: <Action extends PeopleAction>(
    me: Actor<Rank> | null | undefined,
    target: Target<Rank, Action>,
    action: Action,
    ...next: Partial<Change<Rank, Action>>
  ) => boolean
  /** То же для ручки: нельзя — 403 со словами. */
  assert: <Action extends PeopleAction>(
    me: Actor<Rank>,
    target: Target<Rank, Action>,
    action: Action,
    ...next: Change<Rank, Action>
  ) => void
}

export interface PeoplePolicyOptions<Rank> {
  outranks: Outranks<Rank>
  /**
   * Почта закреплённого владельца: меняет его только он сам, а почту — никто: по ней портал его узнаёт. С ней у каждого человека обязано
   * быть прочитано поле `email`. Пустая не совпадает ни с кем.
   */
  owner?: string | null | undefined
}

/* Поле, которое забыли прочитать, выглядит пустым: старший сошёл бы за младшего, а владелец — за обычного человека. */
function assertRead(person: object, field: string): void {
  if (!(field in person)) throw new Error(`[nuxt-stack] definePeoplePolicy: у человека не прочитано поле ${field}`)
}

/** Лестница ролей, младшая первой. Без роли — младший; с ролью не из списка человек не меняет никого, и его не меняет никто. */
export function byRank(roles: readonly string[]): Outranks<{ role?: string | null | undefined }> {
  return (me, other) => {
    assertRead(other, 'role')
    const [mine = -1, theirs = -1] = [me, other].map(({ role }) => (role ? roles.indexOf(role) : 0))
    return theirs !== -1 && mine >= theirs
  }
}

/** Права, которые хранит база: не ниже тот, у кого есть все права другого. */
export function byPermissions<Rank>(rightsOf: (person: Rank) => readonly string[]): Outranks<Rank> {
  return (me, other) => {
    const mine = new Set(rightsOf(me))
    return rightsOf(other).every((right) => mine.has(right))
  }
}

const ONESELF: Partial<Record<PeopleAction, string>> = {
  ban: 'Нельзя заблокировать себя',
  remove: 'Нельзя удалить себя',
  role: 'Нельзя менять роль самому себе',
  impersonate: 'Войти под самим собой нельзя',
}

const normalized = (email: string | null | undefined): string => email?.trim().toLowerCase() ?? ''

/* То же, что `forbiddenAppError`: h3, Nitro и Sentry узнают отказ по имени и статусу, а тело берут из `toJSON`. */
function forbidden(message: string): Error {
  const body = { status: 403, statusCode: 403, message, data: { code: 'FORBIDDEN' } }
  return Object.assign(new Error(message), { ...body, name: 'HTTPError', toJSON: () => body })
}

export function definePeoplePolicy<Rank>({ outranks, owner }: PeoplePolicyOptions<Rank>): PeoplePolicy<Rank> {
  const ownerEmail = normalized(owner)
  const isOwner = ({ email }: { email?: string | null | undefined }): boolean =>
    ownerEmail !== '' && normalized(email) === ownerEmail

  function refusal(
    { user, session: { impersonatedBy } }: Actor<Rank>,
    target: Newcomer<Rank>,
    action: PeopleAction,
    next?: Changes<Rank>[keyof Changes<Rank>],
  ): string | undefined {
    const isVisit = typeof impersonatedBy === 'string'
    /* Вошедший «как владелец» — не владелец. */
    const isOwnerHimself = isOwner(user) && !isVisit
    if (action === 'create') return outranks(user, target) ? undefined : 'Нельзя выдать больше прав, чем есть у вас'
    if (ownerEmail !== '') assertRead(target, 'email')
    /* Отсюда в сессию записали бы того, под кем вошли, и настоящего человека было бы не узнать. */
    if (action === 'impersonate' && isVisit) return 'Вы уже вошли под чужим именем, сначала вернитесь к себе'
    if ((target.id === user.id || target.id === impersonatedBy) && action in ONESELF) return ONESELF[action]
    if (isOwner(target) && !isOwnerHimself) return 'Владельца портала меняет только он сам'
    /* Своё имя и почту человек меняет и там, где равный уже не младше. */
    const isOwnCard = target.id === user.id && !isVisit && (action === 'rename' || action === 'email')
    if (!isOwnCard && !outranks(user, target)) return 'У этого человека больше прав, чем у вас: менять его нельзя'
    if (action === 'impersonate' && isBanned(target)) return 'Человек заблокирован, войти под ним нельзя'
    if (action === 'email' && isOwner(target)) {
      const isSame = next !== undefined && isOwner(next)
      return isSame ? undefined : 'Почта владельца закреплена в настройках портала, меняют её там'
    }
    if (next === undefined) return undefined
    const after = { ...target, ...next }
    if (!isOwnCard && !outranks(user, after)) return 'Нельзя выдать больше прав, чем есть у вас'
    return isOwner(after) && !isOwner(target) ? 'Этот адрес закреплён за владельцем портала' : undefined
  }

  return {
    can: (me, target, action, ...[next]) => (me ? refusal(me, target, action, next) === undefined : false),
    assert(me, target, action, ...[next]) {
      const text = refusal(me, target, action, next)
      if (text !== undefined) throw forbidden(text)
    },
  }
}
