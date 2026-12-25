/* Объявление `data-table.vue`: чужих `.vue` проверка типов проекта не разбирает. Пропсы записаны и там — рантайм Vue строит по ним; что
   записи совпадают, сверяет test/tables/data-table-types.test.ts. */

import type { TableProps, TableRow } from '@nuxt/ui'
import type { navigateTo } from 'nuxt/app'
import type { AllowedComponentProps, ComponentCustomProps, VNode, VNodeProps } from 'vue'

import type { DataTableColumn } from './columns.ts'
import type { List } from './list.ts'

export type { DataTableColumn } from './columns.ts'

type Identified = { id: string | number }

export interface DataTableProps<Row extends Identified> {
  /** То, что вернул `useList`. */
  list: List<Row>
  columns: DataTableColumn<Row>[]
  /** Имя таблицы для программы чтения с экрана: «Заказы». */
  caption?: string
  /** Words of a list with nothing in it: «Заказов пока нет». Under a search or filters the table has its own, and a failure never shows them. */
  empty?: string
  /** Страница строки. С Ctrl и колесом открывается в новой вкладке, а выделение текста и кнопки внутри строки её не открывают. */
  to?: (row: Row) => NonNullable<Parameters<typeof navigateTo>[0]>
  /** Вместо `to`: строка открывает окно или панель. */
  onOpen?: (row: Row) => void
  /** Отмеченные строки, и те, что ушли с экрана. Задан — в таблице есть галочки, а без `to` и `@open` строку отмечает и щелчок по ней. */
  selected?: Row[]
  'onUpdate:selected'?: (selected: Row[]) => void
}

/** Уходит в `UTable` как есть: классы строк и раскрытые строки. */
type Passed<Row extends Identified> = Pick<TableProps<Row>, 'meta'> & {
  expanded?: true | Record<string, boolean>
  'onUpdate:expanded'?: (expanded: true | Record<string, boolean>) => void
}

export interface DataTableSlots<Row extends Identified> {
  /** Ячейка колонки: `#client-cell="{ row }"`, запись — в `row.original`. */
  [cell: `${string}-cell`]: (props: { row: TableRow<Row> }) => unknown
  /** Вместо слов `empty`: своя картинка, кнопка «Создать». */
  empty?: () => unknown
  /** Instead of «Ничего не нашлось», when a search or a filter leaves nothing. `reset` clears both. */
  'nothing-found'?: (props: { reset: () => void }) => unknown
  /** Рядом со словами «Выбрано 3»: сумма, кнопки над выбранным. */
  selected?: (props: { rows: Row[] }) => unknown
  /** Раскрытая строка (`v-model:expanded`). */
  expanded?: (props: { row: TableRow<Row> }) => unknown
}

type Props<Row extends Identified> = DataTableProps<Row> & Passed<Row>

declare const DataTable: <Row extends Identified>(
  props: Props<Row> & VNodeProps & AllowedComponentProps & ComponentCustomProps,
  context?: { slots: DataTableSlots<Row>; attrs: Record<string, unknown>; emit: () => void },
) => VNode & { __ctx?: { props: Props<Row>; slots: DataTableSlots<Row> } }
export default DataTable
