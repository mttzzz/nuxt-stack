import { createFailureText } from '@mttzzz/nuxt-stack/errors'
import { type List, useList } from '@mttzzz/nuxt-stack/tables'
import DataTable, {
  type ColumnWidth,
  type DataTableColumn,
  type DataTableSlots,
} from '@mttzzz/nuxt-stack/tables/data-table'
import { createSortableHeader } from '@mttzzz/nuxt-stack/tables/sortable-header'

interface Order {
  id: number
  client: string
  amount: number
}

/* Vue's type check learns a template's events from here: `@open` with the type of the row. */
type InTemplate = NonNullable<ReturnType<typeof DataTable<Order>>['__ctx']>['props']
export const open: InTemplate['onOpen'] = (order) => order.amount.toFixed()

export function tables(selected: Order[]): unknown[] {
  const list = useList<Order, { sum: number }>({
    route: useRoute(),
    router: useRouter(),
    url: '/api/orders',
    defaultSort: { by: 'id', order: 'desc' },
    tabKey: 'kind',
    tabInitial: 'mine',
    history: 'push',
    memoryKey: '/orders',
    failureText: createFailureText({ codes: { LIMIT: 'Слишком часто' } }),
  })
  const spinning: boolean = list.isLoading.value
  const width: ColumnWidth = { width: '140px', from: 'sm' }
  const slots: DataTableSlots<Order> = { 'nothing-found': ({ reset }) => reset() }
  const columns: DataTableColumn<Order>[] = [
    {
      accessorKey: 'client',
      header: createSortableHeader(list, 'client', 'Клиент'),
      meta: { weight: 2, class: { td: 'p-2' } },
    },
    { id: 'amount', header: 'Сумма', meta: { width: '140px' } },
    // @ts-expect-error -- a width is a CSS string
    { id: 'amount', header: 'Сумма', meta: { width: 140 } },
    { id: 'client', header: 'Клиент', meta: { from: 'sm' } },
    // @ts-expect-error -- a breakpoint of Tailwind
    { id: 'client', header: 'Клиент', meta: { from: 'phone' } },
  ]
  const nameless = {} as List<{ title: string }>
  return [
    spinning,
    width,
    slots,
    DataTable({ list, columns, to: ({ id }) => `/orders/${id}`, selected, empty: 'Заказов нет' }),
    DataTable({ list, columns, to: ({ id }) => ({ path: '/orders', query: { id } }) }),
    DataTable({ list, columns, onOpen: (order) => order.amount.toFixed(), meta: { class: { tr: 'group' } } }),
    // @ts-expect-error -- a row without an address has nothing to open: the router would take `undefined` for the home page
    DataTable({ list, columns, to: ({ id }) => (id > 1 ? `/orders/${id}` : undefined) }),
    // @ts-expect-error -- rows are told apart by `id`
    DataTable({ list: nameless, columns: [] }),
    // @ts-expect-error -- there is nothing to show without a list
    DataTable({ columns }),
  ]
}
