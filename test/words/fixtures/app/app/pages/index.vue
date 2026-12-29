<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query'

const i18n = useI18nIfAny()
const refused = ref<unknown>()
const { data } = useQuery({
  queryKey: ['orders'],
  queryFn: () => $fetch<string[]>('/api/orders'),
})
/* The test names the refusal: `ask('own')`. */
onMounted(() => {
  Object.assign(window, {
    fail(text: string) {
      refused.value = new Error(text)
    },
    async ask(what: string, bytes = 0) {
      refused.value = undefined
      await $fetch(`/api/refuse?what=${what}`, { method: 'POST', body: 'x'.repeat(bytes) }).catch((error: unknown) => {
        refused.value = error
      })
    },
  })
})
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #header>
        <UDashboardNavbar :title="i18n?.t('orders')" />
      </template>
      <template #body>
        <p data-testid="refusal">
          {{ refused && failureText(refused, { fallback: i18n?.t('notSaved') ?? '', isWrite: false }) }}
        </p>
        <p>{{ data?.join() }}</p>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
