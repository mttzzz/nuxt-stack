/* КОГО ИЗ ЛЮДЕЙ МОЖНО МЕНЯТЬ — одно правило на сервер и кнопки. Кто вообще управляет людьми, решает право ручки, а здесь — можно ли этого
   человека. Без Better Auth, базы, Vue и `nitro/h3`: файл едет и во вкладку. */

import { isBanned } from './banned.ts'
import { OWN_VISIT } from './visit.ts'

export type PeopleAction =
  /** Имя и всё, у чего своего действия нет: телефон, должность, фото. */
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
  /** `impersonatedBy` назван всегда, хоть и пустой: из входа «как» собой считается и тот, кто вошёл на самом деле. */
  session: { id: string; impersonatedBy: string | null | undefined }
}

/* Всё, на что смотрит правило, у цели обязано быть прочитано: без роли старший сошёл бы за младшего. */
type Target<Rank, Action> = Required<Rank> & (Action extends 'create' ? Newcomer<Rank> : Person<Rank>)

/** Каким человек станет: по нему самому не видно, что ему дают роль старше вашей. */
interface Changes<Rank> {
  role: Required<Rank>
  email: { email: string }
}
type Change<Rank, Action> = Action extends keyof Changes<Rank> ? [next: Changes<Rank>[Action]] : []

/** Сессии нет — нельзя. Для роли и почты без `next` — можно ли их менять вообще: показывать ли поле. */
type Question<Rank, Answer> = <Action extends PeopleAction>(
  me: Actor<Rank> | null | undefined,
  target: Target<Rank, Action>,
  action: Action,
  ...next: Partial<Change<Rank, Action>>
) => Answer

export interface PeoplePolicy<Rank> {
  /** Почему нельзя, словами для экрана; `undefined` — можно. */
  refusal: Question<Rank, string | undefined>
  /** Можно ли. */
  can: Question<Rank, boolean>
  /** То же для ручки: нельзя — 403 со словами. */
  assert: <Action extends PeopleAction>(
    me: Actor<Rank>,
    target: Target<Rank, Action>,
    action: Action,
    ...next: Change<Rank, Action>
  ) => void
  /** Закреплённый ли это владелец. */
  isOwner: (person: { email: string | null | undefined }) => boolean
}

export interface PeoplePolicyOptions<Rank> {
  outranks: Outranks<Rank>
  /** Под кем ещё нельзя войти, сверх `outranks`: равного, например, менять можно, а входить под ним — нет. */
  mayImpersonate?: Outranks<Rank> | undefined
  /**
   * Почта закреплённого владельца: меняет его только он сам, а почту — никто: по ней портал его узнаёт. С этой настройкой, и пустой тоже, у
   * каждого человека обязано быть поле `email`, и у того, кого заводят. Пустая не совпадает ни с кем.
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

const TOO_MUCH = 'Нельзя выдать права, которых нет у вас'
const OWNERS_EMAIL = 'Этот адрес закреплён за владельцем портала'

const normalized = (email: string | null | undefined): string => email?.trim().toLowerCase() ?? ''

/* Права приходят списком, и порядок в нём ничего не значит. */
function isSame(before: unknown, after: unknown): boolean {
  if (!Array.isArray(before) || !Array.isArray(after)) return before === after
  const had = new Set(before)
  return had.size === new Set(after).size && after.every((item) => had.has(item))
}

/* То же, что `forbiddenAppError`: h3, Nitro и Sentry узнают отказ по имени и статусу, а тело берут из `toJSON`. */
function forbidden(message: string): Error {
  const body = { status: 403, statusCode: 403, message, data: { code: 'FORBIDDEN' } }
  return Object.assign(new Error(message), { ...body, name: 'HTTPError', toJSON: () => body })
}

export function definePeoplePolicy<Rank>(options: PeoplePolicyOptions<Rank>): PeoplePolicy<Rank> {
  const { outranks, mayImpersonate, owner } = options
  const ownerEmail = normalized(owner)
  /* На стенде настройка бывает пустой: о почте, которую забыли прочитать, иначе узнали бы только на проде. */
  const needsEmail = 'owner' in options
  const isOwner = ({ email }: { email?: string | null | undefined }): boolean =>
    ownerEmail !== '' && normalized(email) === ownerEmail

  function refusalOf(
    me: Actor<Rank> | null | undefined,
    target: Newcomer<Rank>,
    action: PeopleAction,
    next?: Changes<Rank>[keyof Changes<Rank>],
  ): string | undefined {
    if (!me) return 'Требуется авторизация'
    const { user, session } = me
    const { impersonatedBy } = session
    if (needsEmail) assertRead(target, 'email')
    if (action === 'create') {
      /* Роль ниже нужной осталась бы у владельца навсегда: его не меняет никто. */
      if (isOwner(target)) return OWNERS_EMAIL
      return outranks(user, target) ? undefined : TOO_MUCH
    }
    const isEntry = action === 'impersonate'
    const isVisit = typeof impersonatedBy === 'string'
    const isOneself = target.id === user.id || target.id === impersonatedBy
    /* From inside a visit both cards are view-only: of the person visited and of the one who came. */
    if (isVisit && isOneself) return OWN_VISIT
    /* Отсюда в сессию записали бы того, под кем вошли, и настоящего человека было бы не узнать. */
    if (isEntry && isVisit) return 'Вы уже вошли под чужим именем, сначала вернитесь к себе'
    /* Форма шлёт карточку целиком: прежние роль и почта в ней — не правка. */
    const isUnchanged =
      next !== undefined &&
      Object.entries(next).every(([field, value]) =>
        field === 'email' ? normalized(value) === normalized(target.email) : isSame(Reflect.get(target, field), value),
      )
    if (isOneself && action in ONESELF && !isUnchanged) return ONESELF[action]
    /* Вошедший «как владелец» — не владелец. */
    if (isOwner(target) && (isVisit || !isOwner(user))) {
      return isEntry ? 'Под владельцем портала войти нельзя' : 'Владельца портала меняет только он сам'
    }
    /* Своё имя и почту человек меняет и там, где равный уже не младше. */
    const isOwnCard = target.id === user.id && (action === 'rename' || action === 'email' || isUnchanged)
    if (!isOwnCard && !outranks(user, target)) {
      return `У этого человека есть права, которых нет у вас: ${isEntry ? 'войти под ним' : 'менять его'} нельзя`
    }
    if (isEntry) {
      if (mayImpersonate && !mayImpersonate(user, target)) return 'Войти под этим человеком вам нельзя'
      return isBanned(target) ? 'Человек заблокирован, войти под ним нельзя' : undefined
    }
    if (isUnchanged) return undefined
    if (action === 'email' && isOwner(target)) return 'Почта владельца закреплена в настройках портала, меняют её там'
    if (next === undefined) return undefined
    const after = { ...target, ...next }
    if (isOwner(after)) return OWNERS_EMAIL
    return isOwnCard || outranks(user, after) ? undefined : TOO_MUCH
  }

  return {
    isOwner,
    refusal: (me, target, action, ...[next]) => refusalOf(me, target, action, next),
    can: (me, target, action, ...[next]) => refusalOf(me, target, action, next) === undefined,
    assert(me, target, action, ...[next]) {
      const text = refusalOf(me, target, action, next)
      if (text !== undefined) throw forbidden(text)
    },
  }
}
