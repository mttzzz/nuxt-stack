import { isFields } from '../../errors/fields.ts'

/* Классы — следом, списки сочетаний — в конец, остальное — вглубь. */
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

/** Тема Nuxt UI с заводскими классами пакета после её собственных. */
export function extendTheme<T extends object>(theme: T, factories: readonly object[]): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- добавлены только классы, вид темы прежний
  return factories.reduce<unknown>(extend, theme) as T
}
