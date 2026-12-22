import { createLogger } from '../../sentry/runtime/client-logger.ts'
import { type Ability, type AbilityArgs, type AbilityKey, allows, type PlainAbilityKey } from '../index.ts'
import { abilityNamed, currentAccess, userOf } from './store.ts'

const logger = createLogger('access')
/* `can` зовёт каждая перерисовка: без этого одна сломанная способность завалила бы Sentry. */
const reported = new Set<unknown>()

/**
 * Можно ли вошедшему человеку; реактивно — и в коде, и в шаблоне. Вместо способности годится её имя. Способность, которая упала, — «нельзя»
 * и один отчёт в Sentry: страница от неё не падает.
 */
export function can(ability: Ability | PlainAbilityKey): boolean
export function can<Args extends unknown[]>(ability: Ability<Args>, ...args: Args): boolean
export function can<Key extends AbilityKey>(ability: Key, ...args: AbilityArgs<Key>): boolean
export function can(ability: Ability<unknown[]> | string, ...args: unknown[]): boolean {
  /* Сессию знает только браузер. */
  if (import.meta.server) return false
  const user = userOf(currentAccess().session.value)
  try {
    return allows(typeof ability === 'string' ? abilityNamed(ability) : ability, user, ...args)
  } catch (error) {
    if (!reported.has(ability)) logger.error('способность упала, доступ закрыт', error)
    reported.add(ability)
    return false
  }
}
