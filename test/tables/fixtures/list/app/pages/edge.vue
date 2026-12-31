<script setup lang="ts">
/* A table wider than a phone, with the buttons of a row at its end. `buttons`: how many of them, one by default; `own`: the project pins a
   column itself; `box`: the table stands under something tall in a box that scrolls (`auto`) or does not (`hidden`). */
import { actionsColumn, useList } from '@mttzzz/nuxt-stack/tables'
import DataTable, { type DataTableColumn } from '@mttzzz/nuxt-stack/tables/data-table'

import type { Order } from '~~/server/utils/orders'

const { query } = useRoute()
const buttons = ref(Number(query.buttons ?? 1))
Object.assign(window, { buttons })
const box = query.box === undefined ? undefined : String(query.box)
const list = useList<Order>({
  route: useRoute(),
  router: useRouter(),
  url: '/api/orders',
  defaultSort: { by: 'createdAt', order: 'desc' },
})
const columns = computed<DataTableColumn<Order>[]>(() => [
  { accessorKey: 'number', header: 'Номер', meta: { width: '120px' } },
  { accessorKey: 'client', header: 'Клиент', meta: { minWidth: '260px' } },
  { id: 'open', header: () => h('button', { type: 'button' }, 'Сумма'), meta: { width: '130px' } },
  /* `plain`: the project has made the column itself, for small buttons. */
  query.plain === undefined ? actionsColumn(buttons.value) : { id: 'actions', header: '', meta: { width: '64px' } },
])
const selected = ref<Order[]>([])
const pressed = ref(0)
</script>

<template>
  <main
    class="flex min-w-0 flex-1 flex-col"
    :style="{ overflowY: box as 'auto' | 'hidden' | undefined }"
  >
    <div
      v-if="box"
      data-testid="tall"
      class="h-60 shrink-0"
    >
      {{ pressed }}
    </div>
    <DataTable
      v-model:selected="selected"
      :list="list"
      :columns="columns"
      :column-pinning="query.own === undefined ? undefined : { right: ['open'] }"
      :meta="{ class: { tr: (row) => (row.original.id === 3 ? 'bg-warning/10' : '') } }"
      caption="Заказы"
    >
      <template #open-cell="{ row }">{{ row.original.amount }}</template>
      <template #actions-cell="{ row }">
        <UButton
          v-for="button in buttons"
          :key="button"
          icon="i-lucide-trash"
          color="neutral"
          variant="ghost"
          :size="query.plain === undefined ? undefined : 'xs'"
          :aria-label="`Кнопка ${button} ${row.original.number}`"
          @click="pressed += 1"
        />
      </template>
    </DataTable>
  </main>
</template>
