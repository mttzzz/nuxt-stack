<script setup lang="ts">
/* A table that says nothing about the key of a row, with everything a person may be in the middle of. The list is in `?rows=`. */
import type { TableColumn } from '@nuxt/ui'

interface Row {
  id?: number | string
  code: string
  name: string
  children?: Row[]
}
const row = (id: number | string | undefined, name: string, children?: Row[]): Row => ({
  ...(id !== undefined && { id }),
  code: `code-${name}`,
  name,
  ...(children && { children }),
})
const LISTS: Record<string, () => Row[]> = {
  plain: () => [1, 2, 3, 4, 5].map((id) => row(id, `row ${id}`)),
  /* A list joined with something: one record in two rows. */
  twins: () => [row(1, 'one'), row(2, 'two, first'), row(2, 'two, second'), row(3, 'three')],
  /* Of these the second has the number of the place the first stands at. */
  bare: () => [row(undefined, 'bare'), row(0, 'zero'), row(undefined, 'bare too')],
  nested: () => [row('a', 'a', [row(1, 'a one'), row(2, 'a two')]), row('b', 'b', [row(1, 'b one'), row(2, 'b two')])],
}

const { rows: list = 'plain', virtual, own } = useRoute().query as Record<string, string | undefined>
const rows = ref(LISTS[list]!())
const expanded = ref<Record<string, boolean>>({})
const selected = ref<Record<string, boolean>>({})
const acted = ref('')
const columns: TableColumn<Row>[] = [{ id: 'tick' }, { accessorKey: 'name' }, { id: 'note' }, { id: 'menu' }]
const getRowId = own === undefined ? undefined : ({ code }: Row) => code

/* What `useSortable` of VueUse does when a row is dropped: the row goes back in the document, then the list is changed. */
function drag(from: number, to: number): void {
  const body = document.querySelector('tbody')!
  const dragged = body.children[from]!
  dragged.remove()
  body.insertBefore(dragged, body.children[from] ?? null)
  const moved = [...rows.value]
  moved.splice(to, 0, ...moved.splice(from, 1))
  rows.value = moved
}
onMounted(() => Object.assign(window, { rows, drag }))
</script>

<template>
  <main>
    <output>{{ acted }}</output>
    <UTable
      v-model:expanded="expanded"
      v-model:row-selection="selected"
      :data="rows"
      :columns="columns"
      :virtualize="virtual !== undefined"
      :get-row-id="getRowId"
      :get-sub-rows="(row: Row) => row.children"
      class="h-96"
    >
      <template #tick-cell="{ row }">
        <UCheckbox
          :aria-label="`tick ${row.original.name}`"
          :model-value="row.getIsSelected()"
          @update:model-value="row.toggleSelected()"
        />
        <UButton
          :label="`more ${row.original.name}`"
          @click="row.toggleExpanded()"
        />
      </template>
      <template #name-cell="{ row }">
        <span
          data-name
          :data-key="row.id"
          >{{ row.original.name }}</span
        >
      </template>
      <template #note-cell="{ row }"><input :aria-label="`note ${row.original.name}`" /></template>
      <template #menu-cell="{ row }">
        <UDropdownMenu :items="[{ label: 'Delete', onSelect: () => void (acted = row.original.name) }]">
          <UButton :label="`menu ${row.original.name}`" />
        </UDropdownMenu>
      </template>
      <template #expanded="{ row }">
        <p data-more>about {{ row.original.name }}</p>
      </template>
    </UTable>
  </main>
</template>
