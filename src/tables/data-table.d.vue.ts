/* Declaration of `data-table.vue`: the project's type check does not parse other packages' `.vue` files. The props are written there too,
   since the Vue runtime builds from them; test/tables/data-table-types.test.ts verifies that the two match. */

import type { TableProps, TableRow } from '@nuxt/ui'
import type { navigateTo } from 'nuxt/app'
import type { AllowedComponentProps, ComponentCustomProps, VNode, VNodeProps } from 'vue'

import type { DataTableColumn } from './columns.ts'
import type { List } from './list.ts'

export type { DataTableColumn } from './columns.ts'

type Identified = { id: string | number }

export interface DataTableProps<Row extends Identified> {
  /** What `useList` returned. */
  list: List<Row>
  columns: DataTableColumn<Row>[]
  /** Table name for a screen reader: «Заказы». */
  caption?: string
  /** Words of a list with nothing in it: «Заказов пока нет». Under a search or filters the table has its own, and a failure never shows them. */
  empty?: string
  /** The row's page. Opens in a new tab with Ctrl or the wheel button, while text selection and buttons inside the row do not open it. */
  to?: (row: Row) => NonNullable<Parameters<typeof navigateTo>[0]>
  /** Instead of `to`: the row opens a window or a panel. */
  onOpen?: (row: Row) => void
  /** Selected rows, including those that left the screen. When set, the table has checkboxes,
   * and without `to` and `@open` a click on a row also selects it. */
  selected?: Row[]
  'onUpdate:selected'?: (selected: Row[]) => void
}

/** Passed to `UTable` as is: row classes and expanded rows. */
type Passed<Row extends Identified> = Pick<TableProps<Row>, 'meta'> & {
  expanded?: true | Record<string, boolean>
  'onUpdate:expanded'?: (expanded: true | Record<string, boolean>) => void
}

export interface DataTableSlots<Row extends Identified> {
  /** Column cell: `#client-cell="{ row }"`, the record is in `row.original`. */
  [cell: `${string}-cell`]: (props: { row: TableRow<Row> }) => unknown
  /** Instead of the `empty` text: your own picture, a «Создать» button. */
  empty?: () => unknown
  /** Next to the words «Выбрано 3»: a total, buttons that act on the selection. */
  selected?: (props: { rows: Row[] }) => unknown
  /** Expanded row (`v-model:expanded`). */
  expanded?: (props: { row: TableRow<Row> }) => unknown
}

type Props<Row extends Identified> = DataTableProps<Row> & Passed<Row>

declare const DataTable: <Row extends Identified>(
  props: Props<Row> & VNodeProps & AllowedComponentProps & ComponentCustomProps,
  context?: { slots: DataTableSlots<Row>; attrs: Record<string, unknown>; emit: () => void },
) => VNode & { __ctx?: { props: Props<Row>; slots: DataTableSlots<Row> } }
export default DataTable
