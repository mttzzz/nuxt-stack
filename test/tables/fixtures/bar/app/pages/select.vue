<script setup lang="ts">
/* A form select that searches through an endpoint. */
import { useSelectSearch } from '@mttzzz/nuxt-stack/tables'

const owner = ref<number>()
const isOpen = ref(false)
const people = useSelectSearch<number>({ endpoint: '/api/people', modelValue: owner, openRef: isOpen })
</script>

<template>
  <div class="p-3">
    <USelectMenu
      v-model="people.selected.value"
      v-model:open="isOpen"
      v-model:search-term="people.searchTerm.value"
      class="w-60"
      aria-label="Ответственный"
      :items="people.items.value"
      ignore-filter
    />
    <pre data-testid="query">{{ owner ?? 0 }}</pre>
  </div>
</template>
