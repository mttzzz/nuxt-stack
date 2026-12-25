import { type List, useList } from '@mttzzz/nuxt-stack/tables'
import DataTable, { type DataTableColumn } from '@mttzzz/nuxt-stack/tables/data-table'
import { createSortableHeader } from '@mttzzz/nuxt-stack/tables/sortable-header'

interface Order {
  id: number
  client: string
  amount: number
}

/* This is where the Vue type check learns the template events: `@open` with the row type. */
type InTemplate = NonNullable<ReturnType<typeof DataTable<Order>>['__ctx']>['props']
export const open: InTemplate['onOpen'] = (order) => order.amount.toFixed()

export function tables(selected: Order[]): unknown[] {
  const list = useList<Order, { sum: number }>({
    route: useRoute(),
    router: useRouter(),
    url: '/api/orders',
    defaultSort: { by: 'id', order: 'desc' },
  })
  const columns: DataTableColumn<Order>[] = [
    {
      accessorKey: 'client',
      header: createSortableHeader(list, 'client', 'Клиент'),
      meta: { weight: 2, class: { td: 'p-2' } },
    },
    { id: 'amount', header: 'Сумма', meta: { width: '140px' } },
    // @ts-expect-error -- width is a CSS string
    { id: 'amount', header: 'Сумма', meta: { width: 140 } },
  ]
  const nameless = {} as List<{ title: string }>
  return [
    DataTable({ list, columns, to: ({ id }) => `/orders/${id}`, selected, empty: 'Заказов нет' }),
    DataTable({ list, columns, to: ({ id }) => ({ path: '/orders', query: { id } }) }),
    DataTable({ list, columns, onOpen: (order) => order.amount.toFixed(), meta: { class: { tr: 'group' } } }),
    // @ts-expect-error -- a row without an address has nothing to open: the router would take `undefined` as the home page
    DataTable({ list, columns, to: ({ id }) => (id > 1 ? `/orders/${id}` : undefined) }),
    // @ts-expect-error -- rows are identified by `id`
    DataTable({ list: nameless, columns: [] }),
    // @ts-expect-error -- without a list there is nothing to show
    DataTable({ columns }),
  ]
}
