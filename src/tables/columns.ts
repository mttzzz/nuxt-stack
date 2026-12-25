/* ШИРИНЫ КОЛОНОК считаются от ширины таблицы, а не от содержимого: при догрузке колонки стоят. */

import type { TableColumn } from '@nuxt/ui'

export interface ColumnWidth {
  /** Своя ширина в CSS (`'140px'`): дате, числу, значку, кнопкам. Такая ячейка не переносится. Без неё колонка делит остаток таблицы с другими. */
  width?: string
  /** Доля остатка, по умолчанию 1. */
  weight?: number
  /** Уже этого колонка не станет, по умолчанию `'8rem'`. Не поместились все — таблица прокручивается вбок. */
  minWidth?: string
}

export type DataTableColumn<Row> = TableColumn<Row> & { meta?: ColumnWidth }

const MIN_WIDTH = '8rem'

type CellClass<Row> = NonNullable<NonNullable<TableColumn<Row>['meta']>['class']>['td']
/* Дате не хватило пары пикселей — выручат поля ячейки, а перенос сделал бы строку вдвое выше. */
const inLine = <Row>(own: CellClass<Row>): CellClass<Row> =>
  typeof own === 'function' ? (cell) => `whitespace-nowrap ${own(cell)}` : `whitespace-nowrap ${own ?? ''}`

/* `cqw`, а не проценты: `calc()` с процентами у ячеек браузеры считают за `auto`, и доли пропали бы. */
export function sized<Row>(columns: readonly DataTableColumn<Row>[]): TableColumn<Row>[] {
  const narrowest = columns.map(({ meta }) => meta?.width ?? meta?.minWidth ?? MIN_WIDTH).join(' + ')
  const shares = columns.reduce((sum, { meta }) => sum + (meta?.width === undefined ? (meta?.weight ?? 1) : 0), 0)
  return columns.map((column) => {
    const { width, weight = 1, minWidth = MIN_WIDTH, class: own, style } = column.meta ?? {}
    const share = `calc(${minWidth} + max(0px, 100cqw - (${narrowest})) * ${weight / shares})`
    const meta = {
      ...column.meta,
      class: { ...own, td: width === undefined ? own?.td : inLine(own?.td) },
      style: { ...style, th: { width: width ?? share } },
    }
    return { ...column, meta }
  })
}
