/* AMOUNT IN BELARUSIAN RUBLES. Kopecks only when there are any. The `byn` class (`./byn.css`) draws the
   trailing `BYN` as the sign. */

const FORMAT = new Intl.NumberFormat('ru', {
  style: 'currency',
  currency: 'BYN',
  currencyDisplay: 'code',
  trailingZeroDisplay: 'stripIfInteger',
  /* No «-0»: a difference rounded to zero is zero. */
  signDisplay: 'negative',
})

/** «1 500,50 BYN», the spaces are non-breaking. A string is a `numeric` from Postgres; no amount gives «—». */
export function formatByn(value: number | string | null | undefined): string {
  return value === null || value === undefined ? '—' : FORMAT.format(Number(value))
}
