<script setup lang="ts">
/* Поле выбора в окне: общую полоску под ним закрывает затемнение. */
import { useSelectSearch } from '@mttzzz/nuxt-stack/tables'

const isOpen = ref(false)
const payee = ref<string>()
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
