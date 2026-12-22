import { abilitiesByName } from './by-name.ts'

export { sessionProblem, type UnavailableKind, unavailableKind } from './session-problem.ts'

/* ПРАВА, общие для сервера и браузера: способность — синхронная функция от пользователя и текст отказа. Без виртуальных модулей и
   настроек: файл грузится и в `bun test`. */

/** Типы проекта — он дополняет интерфейс сам: `user` — пользователь сессии, `abilities` — `typeof` списка модулей способностей. */
export interface Register {}

/* Только по именам полей: тип пользователя сам ссылается на `AbilityKey`, и сравнение самих полей замкнулось бы. */
type Registered<Key extends string, Fallback> = Key extends keyof Register ? Register[Key] : Fallback

/** Пользователь сессии. */
type SessionUser = Registered<'user', { id: string; permissions: string[] }>
/* Отдельной строкой: имя, объявленное с `export`, видно внутри `declare module`, и `user: SessionUser` в файле проекта указывал бы сюда
   же, а не на его собственный тип. */
export type { SessionUser }

/** Список модулей способностей проекта: домен → модуль. Без `Register` — любой. */
export type Abilities = Registered<'abilities', Record<string, Record<string, any>>>

type NamesWhere<Kind> = Extract<
  {
    [Domain in keyof Abilities]: {
      [Name in keyof Abilities[Domain]]: Abilities[Domain][Name] extends Kind ? Name : never
    }[keyof Abilities[Domain]]
  }[keyof Abilities],
  string
>

/** Имя любой способности проекта. Только имена экспортов, без их типов: ключ принимает сама `permission('…')`, и взгляд на тип
 *  экспорта сделал бы константу зависимой от себя (TS7022). */
export type AbilityKey = Extract<{ [Domain in keyof Abilities]: keyof Abilities[Domain] }[keyof Abilities], string>

/** Имя права — того, что выдают ролям и хранят в базе. */
export type PermissionKey = NamesWhere<Permission>

/** Имя способности, которую можно проверить без аргументов: пункт меню, страница, `<Can>`. */
export type PlainAbilityKey = NamesWhere<Ability>

type AbilityNamed<Key> = {
  [Domain in keyof Abilities]: Key extends keyof Abilities[Domain] ? Abilities[Domain][Key] : never
}[keyof Abilities]

/** Аргументы способности с таким именем. */
export type AbilityArgs<Key extends AbilityKey> = [AbilityNamed<Key>] extends [Ability<infer Args>] ? Args : never

/* Параметры адреса — строки: способность, которой нужны объект или число, страница не проверит. */
type RouteParams<Args extends unknown[]> = { [Index in keyof Args]: string } extends infer Params extends Args
  ? Params
  : never

type PageRequirement<Key extends AbilityKey> =
  | (Key extends PlainAbilityKey ? Key : never)
  | (AbilityArgs<Key> extends [] ? never : { name: Key; params: RouteParams<AbilityArgs<Key>> })

/** `definePageMeta({ ability })`: имя способности или имя с параметрами адреса — `{ name: 'viewWallet', params: ['id'] }`. */
export type PageAbility = { [Key in AbilityKey]: PageRequirement<Key> }[AbilityKey]

/** Можно ли пользователю. `Args` — что проверке нужно кроме него. */
export interface Ability<Args extends unknown[] = []> {
  readonly check: (user: SessionUser, ...args: Args) => boolean
  /** Текст отказа. */
  readonly message: string
}

/** Способность, которую выдают: её ключ лежит в `user.permissions`. */
export interface Permission extends Ability {
  readonly permission: string
}

const DENIED_MESSAGE = 'У вас нет доступа к этому ресурсу'

export function defineAbility<Args extends unknown[]>(
  check: (user: SessionUser, ...args: Args) => boolean,
  message = DENIED_MESSAGE,
): Ability<Args> {
  return { check, message }
}

/* Пользователь без массива прав — поломка чтения сессии, а не отказ: молчаливое «нельзя» закрыло бы приложение всем. */
function holds(user: object, key: string): boolean {
  const permissions: unknown = 'permissions' in user ? user.permissions : undefined
  if (!Array.isArray(permissions)) {
    throw new TypeError(`[nuxt-stack] право ${key} не проверить: у пользователя нет массива permissions`)
  }
  return permissions.includes(key)
}

/** Право: его выдают ролям. Ключ обязан совпадать с именем экспорта — это проверяют `permissionCatalog` и `provideAccess`. */
export function permission(key: AbilityKey): Permission {
  return { ...defineAbility((user) => holds(user, key)), permission: key }
}

/** Любое из прав. Само правом не является: его не выдают. */
export function anyPermission(...keys: [AbilityKey, ...AbilityKey[]]): Ability {
  return defineAbility((user) => keys.some((key) => holds(user, key)))
}

/** Проверка без события. Нет пользователя — нельзя. */
export function allows<Args extends unknown[]>(
  ability: Ability<Args>,
  user: SessionUser | null | undefined,
  ...args: Args
): boolean {
  if (user === null || user === undefined) return false
  /* Ровно `true`: из нетипизированного кода приходят и обещание, и объект с отказом, а они «истинны». */
  const answer: unknown = ability.check(user, ...args)
  return answer === true
}

const isPermission = (name: string, { permission: key }: { permission?: string }): name is PermissionKey => key === name

/** Права проекта — для матрицы ролей и проверки ключей из базы. */
export function permissionCatalog(abilities: Abilities): { domain: string; key: PermissionKey }[] {
  return [...abilitiesByName(abilities)].flatMap(([key, { domain, ability }]) =>
    isPermission(key, ability) ? [{ domain, key }] : [],
  )
}
