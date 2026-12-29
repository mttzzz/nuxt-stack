/** The list in words of a language: `either('ru')(['PNG', 'PDF'])` is «PNG или PDF». */
export const either =
  (language: string) =>
  (items: readonly string[]): string =>
    new Intl.ListFormat(language, { type: 'disjunction' }).format(items)
