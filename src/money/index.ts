/* СУММА В БЕЛОРУССКИХ РУБЛЯХ. Копейки — только когда они есть. `BYN` в конце рисует знаком класс `byn` (`./byn.css`). */

const FORMAT = new Intl.NumberFormat('ru', {
  style: 'currency',
  currency: 'BYN',
  currencyDisplay: 'code',
  trailingZeroDisplay: 'stripIfInteger',
  /* Без «-0»: округлённая до нуля разница — ноль. */
  signDisplay: 'negative',
})

/** «1 500,50 BYN», пробелы неразрывные. Строка — `numeric` из Postgres; суммы нет — «—». */
export function formatByn(value: number | string | null | undefined): string {
  return value === null || value === undefined ? '—' : FORMAT.format(Number(value))
}
