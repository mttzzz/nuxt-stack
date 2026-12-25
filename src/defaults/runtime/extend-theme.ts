import { isFields } from '../../errors/fields.ts'

/* Classes go after, compound variant lists are appended to the end, everything else is merged deeper. */
function extend(theme: unknown, factory: unknown): unknown {
  if (theme === undefined) return factory
  if (typeof theme === 'string' && typeof factory === 'string') return `${theme} ${factory}`
  if (Array.isArray(theme)) return [...(theme as unknown[]), ...[factory].flat()]
  if (!isFields(theme) || !isFields(factory)) return factory
  return {
    ...theme,
    ...Object.fromEntries(Object.entries(factory).map(([name, value]) => [name, extend(theme[name], value)])),
  }
}

/** A Nuxt UI theme with the package's default classes after its own. */
export function extendTheme<T extends object>(theme: T, factories: readonly object[]): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only classes are added, the theme's shape is unchanged
  return factories.reduce<unknown>(extend, theme) as T
}
