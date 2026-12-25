/* ШИРИНЫ КОЛОНОК считаются от ширины таблицы, а не от содержимого: при догрузке колонки стоят. */

import type { TableColumn } from '@nuxt/ui'

export interface ColumnWidth {
  /** Своя ширина в CSS (`'150px'`): дате, числу, значку, кнопкам. Без неё колонка делит остаток таблицы с другими такими же. */
  width?: string
  /** Доля остатка, по умолчанию 1. */
  weight?: number
  /** Уже этого колонка не станет, по умолчанию `'8rem'`. Не поместились все — таблица прокручивается вбок. */
  minWidth?: string
}

export type DataTableColumn<Row> = TableColumn<Row> & { meta?: ColumnWidth }

const MIN_WIDTH = '8rem'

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
