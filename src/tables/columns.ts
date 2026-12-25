/* COLUMN WIDTHS are computed from the table width, not from the content: columns stay put while more is loaded. */

import type { TableColumn } from '@nuxt/ui'

export interface ColumnWidth {
  /** Own CSS width (`'150px'`): for a date, number, icon, buttons. Without it the column shares
   * the rest of the table with others like it. */
  width?: string
  /** Share of the remainder, 1 by default. */
  weight?: number
  /** The column will not get narrower than this, `'8rem'` by default. If not all fit, the table scrolls sideways. */
  minWidth?: string
}

export type DataTableColumn<Row> = TableColumn<Row> & { meta?: ColumnWidth }

const MIN_WIDTH = '8rem'

/* `cqw`, not percent: browsers treat `calc()` with percentages on cells as `auto`, and the shares would be lost. */
export function sized<Row>(columns: readonly DataTableColumn<Row>[]): TableColumn<Row>[] {
  const narrowest = columns.map(({ meta }) => meta?.width ?? meta?.minWidth ?? MIN_WIDTH).join(' + ')
  const shares = columns.reduce((sum, { meta }) => sum + (meta?.width === undefined ? (meta?.weight ?? 1) : 0), 0)
  return columns.map((column) => {
    const { width, weight = 1, minWidth = MIN_WIDTH, style } = column.meta ?? {}
    const share = `calc(${minWidth} + max(0px, 100cqw - (${narrowest})) * ${weight / shares})`
    return { ...column, meta: { ...column.meta, style: { ...style, th: { width: width ?? share } } } }
  })
}
