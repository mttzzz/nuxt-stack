import { type List, useList } from '@mttzzz/nuxt-stack/tables'
import DataTable, { type DataTableColumn, type DataTableSlots } from '@mttzzz/nuxt-stack/tables/data-table'
import { createSortableHeader } from '@mttzzz/nuxt-stack/tables/sortable-header'

interface Order {
  id: number
  client: string
  amount: number
}

/* Отсюда проверка типов Vue узнаёт события шаблона: `@open` с типом строки. */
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
  })
  const spinning: boolean = list.isLoading.value
  const slots: DataTableSlots<Order> = { 'nothing-found': ({ reset }) => reset() }
  const columns: DataTableColumn<Order>[] = [
    {
      accessorKey: 'client',
      header: createSortableHeader(list, 'client', 'Клиент'),
      meta: { weight: 2, class: { td: 'p-2' } },
    },
    { id: 'amount', header: 'Сумма', meta: { width: '140px' } },
    // @ts-expect-error -- ширина — строка CSS
    { id: 'amount', header: 'Сумма', meta: { width: 140 } },
    { id: 'client', header: 'Клиент', meta: { from: 'sm' } },
    // @ts-expect-error -- a breakpoint of Tailwind
    { id: 'client', header: 'Клиент', meta: { from: 'phone' } },
  ]
  const nameless = {} as List<{ title: string }>
  return [
    spinning,
    slots,
    DataTable({ list, columns, to: ({ id }) => `/orders/${id}`, selected, empty: 'Заказов нет' }),
    DataTable({ list, columns, to: ({ id }) => ({ path: '/orders', query: { id } }) }),
    DataTable({ list, columns, onOpen: (order) => order.amount.toFixed(), meta: { class: { tr: 'group' } } }),
    // @ts-expect-error -- строке без адреса открыть нечего: `undefined` роутер понял бы как главную
    DataTable({ list, columns, to: ({ id }) => (id > 1 ? `/orders/${id}` : undefined) }),
    // @ts-expect-error -- строки узнаются по `id`
    DataTable({ list: nameless, columns: [] }),
    // @ts-expect-error -- без списка показать нечего
    DataTable({ columns }),
  ]
}
