<script setup lang="ts">
/* A report that scrolls in itself, its totals stuck to the bottom. `?virtual`: only the rows in sight are drawn. */
import type { TableColumn } from '@nuxt/ui'

const route = useRoute()
const rows = Array.from({ length: 60 }, (_, index) => ({ id: index + 1, sum: index * 10 }))
const columns: TableColumn<(typeof rows)[number]>[] = [
  { accessorKey: 'id', header: 'Заказ', footer: 'Итого' },
  { accessorKey: 'sum', header: 'Сумма', footer: '17 700' },
]
</script>

<template>
  <main class="flex h-dvh flex-col">
    <UTable
      :data="rows"
      :columns="columns"
      :virtualize="'virtual' in route.query"
      sticky
      class="min-h-0 flex-1"
      data-testid="report"
    />
  </main>
</template>
