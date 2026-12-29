<script setup lang="ts">
import { type FilterDefinition, useList, useSelectSearch } from '@mttzzz/nuxt-stack/tables'
import DataTable, { type DataTableColumn } from '@mttzzz/nuxt-stack/tables/data-table'
import FilterBar from '@mttzzz/nuxt-stack/tables/filter-bar'
import { createSortableHeader } from '@mttzzz/nuxt-stack/tables/sortable-header'

interface Truck {
  id: number
  name: string
}
const filters: FilterDefinition[] = [
  { key: 'state', label: 'State', type: 'select', options: [{ label: 'Free', value: 'free' }] },
  { key: 'driver', label: 'Driver', type: 'select', asyncOptions: { endpoint: '/api/drivers' } },
  { key: 'day', label: 'Day', type: 'date-range' },
  { key: 'miles', label: 'Miles', type: 'number-range' },
  { key: 'ready', label: 'Ready', type: 'boolean' },
]
const list = useList<Truck>({
  route: useRoute(),
  router: useRouter(),
  url: '/api/trucks',
  defaultSort: { by: 'name', order: 'asc' },
  filters,
  failureText,
})
const columns: DataTableColumn<Truck>[] = [
  { accessorKey: 'name', header: createSortableHeader(list, 'name', 'Truck') },
  { accessorKey: 'id', header: 'No.' },
]
const selected = ref<Truck[]>([])
const driver = ref<number>()
const drivers = useSelectSearch<number>({ endpoint: '/api/drivers', modelValue: driver, immediate: true })
</script>

<template>
  <div class="flex h-dvh flex-col">
    <FilterBar
      :filters="list.filters"
      preset-as="days"
      zone="Pacific/Kiritimati"
    />
    <p data-testid="asked">{{ JSON.stringify(list.filters.apiFilters.value) }}</p>
    <p data-testid="drivers">{{ drivers.items.value.map(({ label }) => label).join('|') }}</p>
    <DataTable
      v-model:selected="selected"
      :list="list"
      :columns="columns"
      caption="Trucks"
    />
  </div>
</template>
