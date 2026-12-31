/* The declaration of `data-table.vue`: a project's type check does not parse foreign `.vue` files. The props are written there too, because Vue
   builds its runtime ones from them; test/tables/data-table-types.test.ts checks that the two match. */

import type { TableProps, TableRow } from '@nuxt/ui'
import type { navigateTo } from 'nuxt/app'
import type { AllowedComponentProps, ComponentCustomProps, VNode, VNodeProps } from 'vue'

import type { DataTableColumn } from './columns.ts'
import type { List } from './list.ts'

export type { ColumnWidth, DataTableColumn } from './columns.ts'

type Identified = { id: string | number }

export interface DataTableProps<Row extends Identified> {
  /** What `useList` returned. */
  list: List<Row>
  columns: DataTableColumn<Row>[]
  /** The table's name for a screen reader: «Заказы». */
  caption?: string
  /** Words of a list with nothing in it: «Заказов пока нет». Under a search or filters the table has its own, and a failure never shows them. */
  empty?: string
  /** The row's page. With Ctrl or the wheel it opens in a new tab; selecting text and buttons inside the row do not open it. */
  to?: (row: Row) => NonNullable<Parameters<typeof navigateTo>[0]>
  /** Instead of `to`: the row opens a dialog or a panel. */
  onOpen?: (row: Row) => void
  /**
   * Which columns stay in view while the others scroll sideways. By default a last column with `id: 'actions'`, once the table is too narrow
   * for all of them; `{}` pins none.
   */
  columnPinning?: { left?: string[]; right?: string[] }
  /** The checked rows, those that left the screen included. When bound, there are checkboxes, and without `to` and `@open` a click checks a row. */
  selected?: Row[]
  'onUpdate:selected'?: (selected: Row[]) => void
}

/** Passed to `UTable` as is: row classes and expanded rows. */
type Passed<Row extends Identified> = Pick<TableProps<Row>, 'meta'> & {
  expanded?: true | Record<string, boolean>
  'onUpdate:expanded'?: (expanded: true | Record<string, boolean>) => void
}

export interface DataTableSlots<Row extends Identified> {
  /** A column's cell: `#client-cell="{ row }"`, the record is `row.original`. */
  [cell: `${string}-cell`]: (props: { row: TableRow<Row> }) => unknown
  /** Instead of the `empty` words: your own picture, a «Создать» button. */
  empty?: () => unknown
  /** Instead of «Ничего не нашлось», when a search or a filter leaves nothing. `reset` clears both. */
  'nothing-found'?: (props: { reset: () => void }) => unknown
  /** Beside «Выбрано 3»: a sum, actions on the selection. */
  selected?: (props: { rows: Row[] }) => unknown
  /** The expanded row (`v-model:expanded`). */
  expanded?: (props: { row: TableRow<Row> }) => unknown
}

type Props<Row extends Identified> = DataTableProps<Row> & Passed<Row>

declare const DataTable: <Row extends Identified>(
  props: Props<Row> & VNodeProps & AllowedComponentProps & ComponentCustomProps,
  context?: { slots: DataTableSlots<Row>; attrs: Record<string, unknown>; emit: () => void },
) => VNode & { __ctx?: { props: Props<Row>; slots: DataTableSlots<Row> } }
export default DataTable
