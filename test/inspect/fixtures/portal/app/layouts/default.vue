<script setup lang="ts">
const items = [
  { label: 'Главная', icon: 'i-lucide-house', to: '/' },
  { label: 'Заказы', icon: 'i-lucide-package', to: '/orders' },
  { label: 'Настройки', icon: 'i-lucide-settings', to: '/settings' },
]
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
