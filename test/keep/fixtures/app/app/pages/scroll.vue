<script setup lang="ts">
/* A table of Nuxt UI in a box of its own, rows after an answer; beside it a list read in portions. */
const rows = ref<{ id: number; title: string }[]>([])
const list = ref<number[]>([])
const portions = Number(useRoute().query.portions ?? 4)
onMounted(async () => {
  await new Promise((resolve) => setTimeout(resolve, 300))
  rows.value = Array.from({ length: 80 }, (_, id) => ({ id, title: `Строка ${id}` }))
  list.value = Array.from({ length: 30 }, (_, id) => id)
})
let isLoading = false
async function more({ target }: Event): Promise<void> {
  const box = target as HTMLElement
  if (isLoading || list.value.length >= portions * 30 || box.scrollHeight - box.scrollTop - box.clientHeight > 200)
    return
  isLoading = true
  await new Promise((resolve) => setTimeout(resolve, 100))
  list.value = Array.from({ length: list.value.length + 30 }, (_, id) => id)
  isLoading = false
}
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #header><UDashboardNavbar title="Списки" /></template>
      <template #body>
        <UTable
          class="h-80 shrink-0"
          :data="rows"
          :columns="[{ accessorKey: 'title', header: 'Название' }]"
        />
        <div
          data-testid="list"
          class="h-60 shrink-0 overflow-y-auto"
          @scroll.passive="more"
        >
          <p
            v-for="item in list"
            :key="item"
            class="h-10"
          >
            Запись {{ item }}
          </p>
        </div>
        <p
          v-for="line in rows.length"
          :key="line"
          class="h-10 shrink-0"
        >
          Абзац {{ line }}
        </p>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
