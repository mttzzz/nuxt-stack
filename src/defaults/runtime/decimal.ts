/* A separator typed out of another habit: `1234.56` where the field writes `1 234,56`. */

const NUMBER = /^(?<sign>[-−]?)(?<digits>[\d.,]+)$/u

/**
 * The same number with a different decimal separator: variants in order, the first one the field accepts wins. Empty means it is not
 * a number or cannot be understood: `1.500` is both one and a half thousand and one and a half, and an amount must not be guessed.
 */
export function decimalVariants(text: string): string[] {
  const { sign = '', digits = '' } = NUMBER.exec(text.replaceAll(/\s/gu, ''))?.groups ?? {}
  const parts = digits.split(/[.,]/u)
  if (parts.length === 1) return digits === '' ? [] : [sign + digits]
  const fraction = parts.pop()!
  const whole = parts.join('')
  const separators = digits.replaceAll(/\d/gu, '')
  const last = separators.at(-1)!
  const isGrouped = separators.length > 1
  /* `1.234.567`: there is no fractional part here, and `1.234.56` is a typo. */
  if (isGrouped && separators.indexOf(last) < separators.length - 1) {
    return /^\d{1,3}(?<rest>[.,]\d{3})+$/u.test(digits) ? [sign + whole + fraction] : []
  }
  if (!isGrouped && fraction.length === 3 && /^[1-9]\d{0,2}$/u.test(whole)) return []
  return ['.', ','].map((separator) => `${sign}${whole}${separator}${fraction}`)
}

/** The one separator of a number becomes the decimal one, unless exactly three digits follow it: `2,5` is `2.5`, `1,234` stays. */
export const loneDecimal = (text: string, separator: string): string =>
  text.replace(/^(?<whole>\D*\d+)(?<sign>[.,])(?!\d{3}\D*$)(?=\d+\D*$)/u, (all, whole: string, sign: string) =>
    sign === separator ? whole + (separator === ',' ? '.' : ',') : all,
  )
