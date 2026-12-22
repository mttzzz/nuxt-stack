import type { Ability } from './index.ts'

interface NamedAbility {
  /** Ключ модуля в списке проекта. */
  domain: string
  /** `permission` есть только у прав. */
  ability: Ability<unknown[]> & { readonly permission?: string }
}

export type NamedAbilities = ReadonlyMap<string, NamedAbility>

const isAbility = (value: unknown): value is NamedAbility['ability'] =>
  typeof value === 'object' && value !== null && 'check' in value

/**
 * Способности проекта по именам экспортов. Имя — это ключ: по нему право выдают ролям, а страница и меню находят проверку. Поэтому ошибка —
 * и право с другим ключом (выданное, оно ничего бы не открыло), и одно имя в двух модулях (проверка зависела бы от их порядка).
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
