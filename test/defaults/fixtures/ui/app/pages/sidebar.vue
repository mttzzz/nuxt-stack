<script setup lang="ts">
import ThemeButton from '@mttzzz/nuxt-stack/sidebar/theme-button'
import SidebarTop from '@mttzzz/nuxt-stack/sidebar/top'

const route = useRoute()
const ITEMS = [
  { label: 'Главная', icon: 'i-lucide-x' },
  { label: 'Заявки', icon: 'i-lucide-check', to: '/sidebar' },
  { label: 'Справочники', icon: 'i-lucide-menu', children: [{ label: 'Страны', to: '/sidebar?page=countries' }] },
]
</script>

<template>
  <UDashboardGroup :storage="route.query.storage === 'cookie' ? 'cookie' : undefined">
    <UDashboardSidebar
      collapsible
      data-testid="ours"
    >
      <template #header="{ collapsed }">
        <SidebarTop :collapsed="collapsed">
          <!-- `?logo=wide` is a project that left its logo in the collapsed sidebar. -->
          <strong
            v-if="route.query.logo === 'wide' || !collapsed"
            class="text-highlighted whitespace-nowrap"
            data-testid="logo"
          >
            Мой портал заявок
          </strong>
        </SidebarTop>
      </template>
      <template #default="{ collapsed }">
        <UNavigationMenu
          :items="ITEMS"
          orientation="vertical"
          :collapsed="collapsed"
        />
      </template>
    </UDashboardSidebar>
    <UDashboardPanel>
      <template #header>
        <UDashboardNavbar title="Главная">
          <template #right>
            <ThemeButton />
          </template>
        </UDashboardNavbar>
      </template>
    </UDashboardPanel>
    <!-- Nuxt UI collapses and opens all sidebars of a group at once: this one is here only when asked for. -->
    <UDashboardSidebar
      v-if="route.query.neighbour"
      collapsible
      side="right"
      data-testid="neighbour"
    >
      <template #header>
        <span>Соседняя</span>
        <UDashboardSidebarCollapse />
      </template>
    </UDashboardSidebar>
  </UDashboardGroup>
</template>
