/* WHICH PEOPLE CAN BE CHANGED: one rule for the server and the buttons. Who manages people at all is decided
   by the endpoint's permission; here it is whether this particular person may be changed. No Better Auth,
   database, Vue or `nitro/h3`: the file also ships to the browser tab. */

import { isBanned } from './banned.ts'
import { OWN_VISIT } from './visit.ts'

export type PeopleAction =
  /** Name and everything that has no action of its own: phone, position, photo. */
  | 'rename'
  /** Separate from name: the sign-in code will go to the new address. */
  | 'email'
  | 'ban'
  | 'unban'
  | 'remove'
  | 'role'
  /** Signing in "as" this person. */
  | 'impersonate'
  | 'create'

/** Whether `me` ranks no lower than `other`. `Rank` is the person's fields that show this. */
export type Outranks<Rank> = (me: Rank, other: Rank) => boolean

/** A person being created: has no `id` yet. */
export type Newcomer<Rank> = Rank & {
  id?: string
  email?: string | null | undefined
  banned?: boolean | null | undefined
  banExpires?: Date | string | null | undefined
}
/** A person's row from the portal's table. */
export type Person<Rank> = Newcomer<Rank> & { id: string }

/** Who is acting: `event.context` on the server, `data` from `useSession()` in the tab. */
export interface Actor<Rank> {
  user: Person<Rank>
  /** `impersonatedBy` is always specified, even if empty: in an "as" sign-in, the one who actually signed in also counts as self. */
  session: { id: string; impersonatedBy: string | null | undefined }
}

/* Everything the rule looks at must be read on the target: without the role a senior would pass for a junior. */
type Target<Rank, Action> = Required<Rank> & (Action extends 'create' ? Newcomer<Rank> : Person<Rank>)

/** What the person will become: the person alone does not show that they are given a role senior to yours. */
interface Changes<Rank> {
  role: Required<Rank>
  email: { email: string }
}
type Change<Rank, Action> = Action extends keyof Changes<Rank> ? [next: Changes<Rank>[Action]] : []

/** No session: not allowed. For role and email without `next`: may they be changed at all (show the field?). */
type Question<Rank, Answer> = <Action extends PeopleAction>(
  me: Actor<Rank> | null | undefined,
  target: Target<Rank, Action>,
  action: Action,
  ...next: Partial<Change<Rank, Action>>
) => Answer

export interface PeoplePolicy<Rank> {
  /** Why it is not allowed, in words for the screen; `undefined` means allowed. */
  refusal: Question<Rank, string | undefined>
  /** Whether it is allowed. */
  can: Question<Rank, boolean>
  /** The same for an endpoint: if not allowed, 403 with the words. */
  assert: <Action extends PeopleAction>(
    me: Actor<Rank>,
    target: Target<Rank, Action>,
    action: Action,
    ...next: Change<Rank, Action>
  ) => void
  /** Whether this is the pinned owner. */
  isOwner: (person: { email: string | null | undefined }) => boolean
}

export interface PeoplePolicyOptions<Rank> {
  outranks: Outranks<Rank>
  /** Whom else one may not log in as, beyond `outranks`: e.g. an equal may be changed but not logged in as. */
  mayImpersonate?: Outranks<Rank> | undefined
  /**
   * Email of the pinned owner: only the owner can change their own record, and nobody can change the email: the portal
   * recognizes the owner by it. With this option, even an empty one, every person must have the `email` field,
   * including one being created. An empty email matches nobody.
   */
  owner?: string | null | undefined
}

/* A field someone forgot to read looks empty: a senior would pass for a junior, the owner for an ordinary person. */
function assertRead(person: object, field: string): void {
  if (!(field in person)) throw new Error(`[nuxt-stack] definePeoplePolicy: у человека не прочитано поле ${field}`)
}

/** Role ladder, most junior first. No role means the most junior;
 * a person with a role not in the list changes nobody, and nobody changes them. */
export function byRank(roles: readonly string[]): Outranks<{ role?: string | null | undefined }> {
  return (me, other) => {
    assertRead(other, 'role')
    const [mine = -1, theirs = -1] = [me, other].map(({ role }) => (role ? roles.indexOf(role) : 0))
    return theirs !== -1 && mine >= theirs
  }
}

/** Permissions stored in the database: whoever has all of the other's permissions is not lower. */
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

/* Permissions come as a list, and the order in it means nothing. */
function isSame(before: unknown, after: unknown): boolean {
  if (!Array.isArray(before) || !Array.isArray(after)) return before === after
  const had = new Set(before)
  return had.size === new Set(after).size && after.every((item) => had.has(item))
}

/* Same as `forbiddenAppError`: h3, Nitro and Sentry recognize a refusal by name and status, and take the body from `toJSON`. */
function forbidden(message: string): Error {
  const body = { status: 403, statusCode: 403, message, data: { code: 'FORBIDDEN' } }
  return Object.assign(new Error(message), { ...body, name: 'HTTPError', toJSON: () => body })
}

export function definePeoplePolicy<Rank>(options: PeoplePolicyOptions<Rank>): PeoplePolicy<Rank> {
  const { outranks, mayImpersonate, owner } = options
  const ownerEmail = normalized(owner)
  /* On a test stand the setting can be empty: otherwise a forgotten read of the email would surface only on production. */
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
      /* A role below the required one would stay with the owner forever: nobody changes the owner. */
      if (isOwner(target)) return OWNERS_EMAIL
      return outranks(user, target) ? undefined : TOO_MUCH
    }
    const isEntry = action === 'impersonate'
    const isVisit = typeof impersonatedBy === 'string'
    const isOneself = target.id === user.id || target.id === impersonatedBy
    /* From inside a visit both cards are view-only: of the person visited and of the one who came. */
    if (isVisit && isOneself) return OWN_VISIT
    /* Logging in from here would write the impersonated person into the session, and the real person could not be identified. */
    if (isEntry && isVisit) return 'Вы уже вошли под чужим именем, сначала вернитесь к себе'
    /* The form sends the whole card: the previous role and email in it are not an edit. */
    const isUnchanged =
      next !== undefined &&
      Object.entries(next).every(([field, value]) =>
        field === 'email' ? normalized(value) === normalized(target.email) : isSame(Reflect.get(target, field), value),
      )
    if (isOneself && action in ONESELF && !isUnchanged) return ONESELF[action]
    /* Someone signed in "as the owner" is not the owner. */
    if (isOwner(target) && (isVisit || !isOwner(user))) {
      return isEntry ? 'Под владельцем портала войти нельзя' : 'Владельца портала меняет только он сам'
    }
    /* People change their own name and email even where an equal is no longer lower in rank. */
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
