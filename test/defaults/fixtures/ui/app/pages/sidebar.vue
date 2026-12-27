<script setup lang="ts">
import SidebarMenu from '@mttzzz/nuxt-stack/sidebar/menu'
import ThemeButton from '@mttzzz/nuxt-stack/sidebar/theme-button'
import SidebarTop from '@mttzzz/nuxt-stack/sidebar/top'

const route = useRoute()
/* `?closes` is a project that closes the menu of a phone itself. */
const isOpen = ref(false)
if (route.query.closes !== undefined) {
  onScopeDispose(
    useRouter().afterEach(() => {
      isOpen.value = false
    }),
  )
}
const ITEMS = [
  { label: 'Главная', icon: 'i-lucide-x' },
  { label: 'Заявки', icon: 'i-lucide-check', to: route.query.closes === undefined ? '/sidebar' : '/sidebar?closes=' },
  {
    label: 'Справочники',
    icon: 'i-lucide-menu',
    children: [
      { label: 'Страны', to: '/sidebar?page=countries' },
      ...Array.from({ length: 24 }, (_, index) => ({ label: `Справочник ${index + 1}`, to: '/sidebar?page=other' })),
    ],
  },
]
</script>

<template>
  <UDashboardGroup :storage="route.query.storage === 'cookie' ? 'cookie' : undefined">
    <UDashboardSidebar
      id="ours"
      v-model:open="isOpen"
      collapsible
      :resizable="route.query.resizable !== undefined"
      :default-size="route.query.size ? Number(route.query.size) : undefined"
      :ui="
        route.query.padding === undefined
          ? {}
          : { body: String(route.query.padding), footer: String(route.query.padding) }
      "
      data-testid="ours"
    >
      <template #header="{ collapsed }">
        <SidebarTop :collapsed="collapsed">
          <!-- `?logo=wide` is a project that left its logo in the collapsed sidebar. -->
          <UButton
            v-if="route.query.logo === 'button' && !collapsed"
            :ui="{ base: 'p-0' }"
            variant="ghost"
            label="Логотип"
            data-testid="logo"
          />
          <strong
            v-else-if="route.query.logo === 'wide' || !collapsed"
            class="text-highlighted whitespace-nowrap"
            data-testid="logo"
          >
            Мой портал заявок
          </strong>
        </SidebarTop>
      </template>
      <template #default="{ collapsed }">
        <UDashboardSearchButton :collapsed="collapsed" />
        <UNavigationMenu
          :items="ITEMS"
          orientation="vertical"
          :collapsed="collapsed"
        />
        <SidebarMenu
          v-if="route.query.menus !== undefined"
          :items="ITEMS.map((item) => ({ ...item, badge: 7 }))"
          :collapsed="collapsed"
        />
      </template>
      <template
        v-if="route.query.menus !== undefined"
        #footer
      >
        <UButton
          icon="i-lucide-check"
          aria-label="Внизу"
          square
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
