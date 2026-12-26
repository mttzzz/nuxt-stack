<script setup lang="ts">
import { useList } from '@mttzzz/nuxt-stack/tables'
import DataTable, { type DataTableColumn } from '@mttzzz/nuxt-stack/tables/data-table'
import FilterBar from '@mttzzz/nuxt-stack/tables/filter-bar'
import { createSortableHeader } from '@mttzzz/nuxt-stack/tables/sortable-header'

import type { Order } from '~~/server/utils/orders'

const STATUSES = { new: 'Новый', work: 'В работе', done: 'Готов' }

const query = useRoute().query
const list = useList<Order>({
  route: useRoute(),
  router: useRouter(),
  url: '/api/orders',
  defaultSort: { by: 'createdAt', order: 'desc' },
  filters: [
    {
      key: 'status',
      label: 'Статус',
      type: 'select',
      options: Object.entries(STATUSES).map(([value, label]) => ({ value, label })),
    },
  ],
  cacheKey: () => 'me',
  history: query.history === 'push' ? 'push' : undefined,
  ownFailure: query.own !== undefined,
  failureText: query.words === undefined ? undefined : () => 'Слишком часто. Подождите минуту.',
})
const isTall = query.tall !== undefined
/* A column that cannot fit any screen. */
const clientWidth = query.wide === undefined ? '180px' : '80rem'
/* The test calls the live event and its own row edits. */
Object.assign(window, { list })

const columns: DataTableColumn<Order>[] = [
  { accessorKey: 'number', header: createSortableHeader(list, 'number', 'Номер'), meta: { width: '120px' } },
  {
    accessorKey: 'client',
    header: createSortableHeader(list, 'client', 'Клиент'),
    meta: { weight: 3, minWidth: clientWidth },
  },
  { id: 'status', header: 'Статус', meta: { minWidth: '110px' } },
  {
    id: 'amount',
    header: createSortableHeader(list, 'amount', 'Сумма'),
    meta: { width: '130px', class: { th: '[&>button]:ms-auto', td: 'text-right' } },
  },
  { id: 'actions', header: '', meta: { width: '64px' } },
]

const selected = ref<Order[]>([])

/* The typed text stays here until it is sent: with `v-model.lazy` any rerender would erase it. */
const typed = ref(list.search.value)
watch(list.search, (value) => (typed.value = value))
const sum = (orders: Order[]) => orders.reduce((total, { amount }) => total + amount, 0).toLocaleString('ru')
</script>

<template>
  <UDashboardPanel :ui="{ body: 'p-0 sm:p-0' }">
    <template #header>
      <UDashboardNavbar title="Заказы" />
      <UDashboardToolbar :ui="{ left: 'min-w-0 flex-1' }">
        <template #left>
          <UInput
            v-model="typed"
            :loading="list.isLate.value"
            @change="list.search.value = typed"
            aria-label="Поиск"
            class="w-32"
          />
          <FilterBar :filters="list.filters" />
        </template>
      </UDashboardToolbar>
    </template>
    <template #body>
      <DataTable
        v-model:selected="selected"
        :list="list"
        :columns="columns"
        :to="({ id }) => `/orders/${id}`"
        caption="Заказы"
        empty="Заказов пока нет"
      >
        <template #client-cell="{ row }">
          <span class="text-highlighted">{{ row.original.client }}</span>
          <br />
          <ULink :to="`/orders/${row.original.id}?tab=chat`">Переписка</ULink>
          <div
            v-if="isTall"
            class="h-36"
          />
        </template>
        <template #status-cell="{ row }">
          <UBadge
            variant="subtle"
            :label="STATUSES[row.original.status]"
          />
        </template>
        <template #amount-cell="{ row }">{{ row.original.amount.toLocaleString('ru') }}</template>
        <template #actions-cell="{ row }">
          <UButton
            icon="i-lucide-trash"
            color="neutral"
            variant="ghost"
            :aria-label="`Удалить ${row.original.number}`"
            @click="list.removeRow(({ id }) => id === row.original.id)"
          />
        </template>
        <template #selected="{ rows }">на {{ sum(rows) }}</template>
      </DataTable>
    </template>
  </UDashboardPanel>
</template>
