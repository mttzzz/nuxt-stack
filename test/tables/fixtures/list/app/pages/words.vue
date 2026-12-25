<script setup lang="ts">
/* Words a phone must not cut: columns with the default minimum, text in plain cells, beside an icon and inside an inline box. */
import { useList } from '@mttzzz/nuxt-stack/tables'
import DataTable, { type DataTableColumn } from '@mttzzz/nuxt-stack/tables/data-table'

import type { Order } from '~~/server/utils/orders'

const list = useList<Order>({
  route: useRoute(),
  router: useRouter(),
  url: '/api/orders',
  defaultSort: { by: 'id', order: 'asc' },
})
const columns: DataTableColumn<Order>[] = [
  { id: 'address', header: 'Адрес' },
  { id: 'company', header: 'Компания' },
  { id: 'place', header: 'Место' },
  { id: 'email', header: 'Почта' },
  { id: 'code', header: 'Код' },
]
</script>

<template>
  <main class="flex min-w-0 flex-1 flex-col">
    <DataTable
      :list="list"
      :columns="columns"
    >
      <template #address-cell>проспект Независимости, 12</template>
      <template #company-cell>Общество с ограниченной ответственностью «Дальний берег»</template>
      <template #place-cell>
        <div class="flex items-center gap-2">
          <UIcon
            name="i-lucide-map-pin"
            class="shrink-0"
          />
          <span>Независимости</span>
        </div>
      </template>
      <template #email-cell>
        <span class="inline-flex">very.long.address.of.someone@corporate-domain.example.com</span>
      </template>
      <template #code-cell>1234567890123456789012345678901234567890</template>
    </DataTable>
  </main>
</template>
