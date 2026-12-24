/* Разделитель, поставленный чужой привычкой: `1234.56` там, где поле пишет `1 234,56`. */

const NUMBER = /^(?<sign>[-−]?)(?<digits>[\d.,]+)$/u

/**
 * Та же запись с другим разделителем дробной части — варианты по порядку, первым подойдёт тот, который примет поле. Пусто — это не
 * число или понять его нельзя: `1.500` и полторы тысячи, и полтора, а угадывать сумму нельзя.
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
  /* `1.234.567`: дробной части тут нет, а `1.234.56` — опечатка. */
  if (isGrouped && separators.indexOf(last) < separators.length - 1) {
    return /^\d{1,3}(?<rest>[.,]\d{3})+$/u.test(digits) ? [sign + whole + fraction] : []
  }
  if (!isGrouped && fraction.length === 3 && /^[1-9]\d{0,2}$/u.test(whole)) return []
  return ['.', ','].map((separator) => `${sign}${whole}${separator}${fraction}`)
}
