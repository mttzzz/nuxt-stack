<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query'

/* A menu counter: the menu works without it, so it is silent about its own failure, and rightly. */
const { data: counts } = useQuery({
  queryKey: ['counts'],
  queryFn: () => $fetch<{ orders: number }>('/api/counts'),
  meta: { ownFailure: true },
})
const items = computed(() => [
  { label: 'Главная', icon: 'i-lucide-house', to: '/' },
  { label: 'Заказы', icon: 'i-lucide-package', to: '/orders', badge: counts.value?.orders },
  { label: 'Настройки', icon: 'i-lucide-settings', to: '/settings' },
])
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar>
      <UNavigationMenu
        :items
        orientation="vertical"
      />
    </UDashboardSidebar>
    <slot />
  </UDashboardGroup>
</template>
