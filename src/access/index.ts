import { say } from '../words/access/index.ts'
import { abilitiesByName } from './by-name.ts'

export { sessionProblem, type UnavailableKind, unavailableKind } from './session-problem.ts'

/* PERMISSIONS, shared by server and browser: an ability is a synchronous function of the user, plus a
   refusal text. No virtual modules or settings: the file is also loaded in `bun test`. */

/**
 * The project's types: it augments the interface itself: `user` is the session user,
 * `abilities` is the `typeof` of the list of ability modules.
 */
export interface Register {}

/* By field names only: the user type itself refers to `AbilityKey`, and comparing the fields themselves would be circular. */
type Registered<Key extends string, Fallback> = Key extends keyof Register ? Register[Key] : Fallback

/** The session user. */
type SessionUser = Registered<'user', { id: string; permissions: string[] }>
/* On a separate line: a name declared with `export` is visible inside `declare module`,
   and `user: SessionUser` in a project file would point here instead of at the project's own type. */
export type { SessionUser }

/** The list of the project's ability modules: domain → module. Without `Register`, any. */
export type Abilities = Registered<'abilities', Record<string, Record<string, any>>>

type NamesWhere<Kind> = Extract<
  {
    [Domain in keyof Abilities]: {
      [Name in keyof Abilities[Domain]]: Abilities[Domain][Name] extends Kind ? Name : never
    }[keyof Abilities[Domain]]
  }[keyof Abilities],
  string
>

/** The name of any ability of the project. Only export names, without their types: `permission('…')` itself accepts the key, and looking at
 *  the export's type would make the constant depend on itself (TS7022). */
export type AbilityKey = Extract<{ [Domain in keyof Abilities]: keyof Abilities[Domain] }[keyof Abilities], string>

/** The name of a permission: what is granted to roles and stored in the database. */
export type PermissionKey = NamesWhere<Permission>

/** The name of an ability that can be checked without arguments: menu item, page, `<Can>`. */
export type PlainAbilityKey = NamesWhere<Ability>

type AbilityNamed<Key> = {
  [Domain in keyof Abilities]: Key extends keyof Abilities[Domain] ? Abilities[Domain][Key] : never
}[keyof Abilities]

/** Arguments of the ability with this name. */
export type AbilityArgs<Key extends AbilityKey> = [AbilityNamed<Key>] extends [Ability<infer Args>] ? Args : never

/* URL parameters are strings: a page will not check an ability that needs an object or a number. */
type RouteParams<Args extends unknown[]> = { [Index in keyof Args]: string } extends infer Params extends Args
  ? Params
  : never

type PageRequirement<Key extends AbilityKey> =
  | (Key extends PlainAbilityKey ? Key : never)
  | (AbilityArgs<Key> extends [] ? never : { name: Key; params: RouteParams<AbilityArgs<Key>> })

/** `definePageMeta({ ability })`: ability name, or a name with URL parameters: `{ name: 'viewWallet', params: ['id'] }`. */
export type PageAbility = { [Key in AbilityKey]: PageRequirement<Key> }[AbilityKey]

/** Whether the user is allowed. `Args` is what the check needs besides the user. */
export interface Ability<Args extends unknown[] = []> {
  readonly check: (user: SessionUser, ...args: Args) => boolean
  /** Denial message. */
  readonly message: string
}

/** An ability that is granted: its key is kept in `user.permissions`. */
export interface Permission extends Ability {
  readonly permission: string
}

/* Read before the app starts, so in the portal's default language; the page gate turns it into the present one. */
const DENIED_MESSAGE = say.denied

export function defineAbility<Args extends unknown[]>(
  check: (user: SessionUser, ...args: Args) => boolean,
  message = DENIED_MESSAGE,
): Ability<Args> {
  return { check, message }
}

/* A user without a permissions array means session reading is broken, not a denial:
   a silent «нельзя» would lock everyone out of the app. */
function holds(user: object, key: string): boolean {
  const permissions: unknown = 'permissions' in user ? user.permissions : undefined
  if (!Array.isArray(permissions)) {
    throw new TypeError(`[nuxt-stack] право ${key} не проверить: у пользователя нет массива permissions`)
  }
  return permissions.includes(key)
}

/** Permission: it is granted to roles. The key must match the export name: `permissionCatalog` and `provideAccess` check this. */
export function permission(key: AbilityKey): Permission {
  return { ...defineAbility((user) => holds(user, key)), permission: key }
}

/** Any of the permissions. It is not itself a permission: it is not granted. */
export function anyPermission(...keys: [AbilityKey, ...AbilityKey[]]): Ability {
  return defineAbility((user) => keys.some((key) => holds(user, key)))
}

/** A check without an event. No user means not allowed. */
export function allows<Args extends unknown[]>(
  ability: Ability<Args>,
  user: SessionUser | null | undefined,
  ...args: Args
): boolean {
  if (user === null || user === undefined) return false
  /* Exactly `true`: untyped code can return a promise or a denial object, and both are "truthy". */
  const answer: unknown = ability.check(user, ...args)
  return answer === true
}

const isPermission = (name: string, { permission: key }: { permission?: string }): name is PermissionKey => key === name

/** The project's permissions: for the role matrix and for validating keys from the database. */
export function permissionCatalog(abilities: Abilities): { domain: string; key: PermissionKey }[] {
  return [...abilitiesByName(abilities)].flatMap(([key, { domain, ability }]) =>
    isPermission(key, ability) ? [{ domain, key }] : [],
  )
}
