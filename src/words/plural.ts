export type Forms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }

/** The form of a word that goes with a number: `plural('ru', { one: 'минуту', few: 'минуты', other: 'минут' })(3)`. */
export function plural(language: string, forms: Forms): (count: number) => string {
  const rules = new Intl.PluralRules(language)
  return (count) => forms[rules.select(count)] ?? forms.other
}
