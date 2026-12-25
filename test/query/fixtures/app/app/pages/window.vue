<script setup lang="ts">
/* A select field in a modal: the overlay covers the common strip beneath it. `?payee` — selected in advance. */
import { useSelectSearch } from '@mttzzz/nuxt-stack/tables'

const isOpen = ref(false)
const { payee: known } = useRoute().query
const payee = ref(typeof known === 'string' ? known : undefined)
const orders = useSelectSearch<string>({ endpoint: '/api/orders', modelValue: payee, openRef: isOpen })
</script>

<template>
  <UModal
    :open="true"
    title="Новый платёж"
  >
    <template #body>
      <USelectMenu
        v-model="payee"
        v-model:open="isOpen"
        v-model:search-term="orders.searchTerm.value"
        :items="orders.items.value"
        :loading="orders.isLoading.value"
        value-key="value"
        ignore-filter
        placeholder="Не выбран"
        aria-label="Получатель"
      />
    </template>
  </UModal>
</template>
