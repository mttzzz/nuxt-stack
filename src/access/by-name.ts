import type { Ability } from './index.ts'

interface NamedAbility {
  /** The module key in the project's list. */
  domain: string
  /** Only permissions have `permission`. */
  ability: Ability<unknown[]> & { readonly permission?: string }
}

export type NamedAbilities = ReadonlyMap<string, NamedAbility>

const isAbility = (value: unknown): value is NamedAbility['ability'] =>
  typeof value === 'object' && value !== null && 'check' in value

/**
 * The project's abilities by export names. The name is the key: the permission is granted to roles by it,
 * and the page and menu find the check by it. So these are errors: a permission with a different key
 * (once granted, it would open nothing), and one name in two modules (the check would depend on their
 * order).
 */
export function abilitiesByName(modules: Readonly<Record<string, object>>): NamedAbilities {
  const found = new Map<string, NamedAbility>()
  for (const [domain, module] of Object.entries(modules)) {
    for (const [name, ability] of Object.entries(module)) {
      if (!isAbility(ability)) continue
      const { permission: key = name } = ability
      if (key !== name) throw new Error(`[nuxt-stack] ${domain}.${name}: у права другой ключ — «${key}»`)
      const other = found.get(name)?.domain
      if (other !== undefined) throw new Error(`[nuxt-stack] способность ${name} есть и в «${other}», и в «${domain}»`)
      found.set(name, { domain, ability })
    }
  }
  return found
}
