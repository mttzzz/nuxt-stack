import { createLogger } from '../../sentry/runtime/client-logger.ts'
import { type Ability, type AbilityArgs, type AbilityKey, allows, type PlainAbilityKey } from '../index.ts'
import { abilityNamed, currentAccess, userOf } from './store.ts'

const logger = createLogger('access')
/* Every re-render calls `can`: without this, one broken ability would flood Sentry. */
const reported = new Set<unknown>()

/**
 * Whether the signed-in person is allowed; reactive, both in code and in the template. The ability's name works in place of the ability.
 * An ability that threw means "not allowed" and one report to Sentry: the page does not crash because of it.
 */
export function can(ability: Ability | PlainAbilityKey): boolean
export function can<Args extends unknown[]>(ability: Ability<Args>, ...args: Args): boolean
export function can<Key extends AbilityKey>(ability: Key, ...args: AbilityArgs<Key>): boolean
export function can(ability: Ability<unknown[]> | string, ...args: unknown[]): boolean {
  /* Only the browser knows the session. */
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
