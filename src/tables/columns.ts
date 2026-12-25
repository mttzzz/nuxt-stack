/* ШИРИНЫ КОЛОНОК считаются от ширины таблицы, а не от содержимого: при догрузке колонки стоят. */

import type { TableColumn } from '@nuxt/ui'

export interface ColumnWidth {
  /** Своя ширина в CSS (`'150px'`): дате, числу, значку, кнопкам. Без неё колонка делит остаток таблицы с другими такими же. */
  width?: string
  /** Доля остатка, по умолчанию 1. */
  weight?: number
  /** The column is never narrower than this. When not all of them fit, the table scrolls sideways. */
  minWidth?: string
  /**
   * The column appears once the table itself is this wide: Tailwind's breakpoints, measured on the table rather than the window, because a
   * table in a panel is narrower than the window.
   */
  from?: keyof typeof BREAKPOINTS
}

/* Tailwind's breakpoints, in rem. */
const BREAKPOINTS = { sm: 40, md: 48, lg: 64, xl: 80, '2xl': 96 }

export type DataTableColumn<Row> = TableColumn<Row> & { meta?: ColumnWidth }

/** `width` — the table's, in rem. */
export const fitting = <Row>(columns: readonly DataTableColumn<Row>[], width: () => number): DataTableColumn<Row>[] =>
  columns.filter(({ meta }) => meta?.from === undefined || width() >= BREAKPOINTS[meta.from])

/* Room for a Russian word of about 17 letters beside the cell's padding: a narrower column cuts words like «Независимости» in two. */
const MIN_WIDTH = '11rem'

/* `cqw`, а не проценты: `calc()` с процентами у ячеек браузеры считают за `auto`, и доли пропали бы. */
export function sized<Row>(columns: readonly DataTableColumn<Row>[]): TableColumn<Row>[] {
  const narrowest = columns.map(({ meta }) => meta?.width ?? meta?.minWidth ?? MIN_WIDTH).join(' + ')
  const shares = columns.reduce((sum, { meta }) => sum + (meta?.width === undefined ? (meta?.weight ?? 1) : 0), 0)
  return columns.map((column) => {
    const { width, weight = 1, minWidth = MIN_WIDTH, style } = column.meta ?? {}
    const share = `calc(${minWidth} + max(0px, 100cqw - (${narrowest})) * ${weight / shares})`
    return { ...column, meta: { ...column.meta, style: { ...style, th: { width: width ?? share } } } }
  })
}
