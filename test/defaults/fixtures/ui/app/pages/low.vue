<script setup lang="ts">
/* What a phone on its side has little room for: the header of a page, a window, the menu. */
import SidebarTop from '@mttzzz/nuxt-stack/sidebar/top'

const ENTRIES = Array.from({ length: 15 }, (_, index) => ({ label: `Раздел ${index + 1}`, icon: 'i-lucide-menu' }))
/* `own` is a project with sizes of its own. */
const WINDOWS = {
  Окно: {},
  Широкое: { ui: { content: 'max-w-4xl' } },
  'Во весь рост': { scrollable: true, ui: { content: 'max-w-4xl' } },
  Своё: { ui: { header: 'py-5', body: 'p-0 sm:p-0', close: 'top-3' } },
}
const open = ref<keyof typeof WINDOWS>()
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar data-testid="sidebar">
      <template #header>
        <SidebarTop>Портал</SidebarTop>
      </template>
      <UNavigationMenu
        :items="ENTRIES"
        orientation="vertical"
      />
      <template #footer>
        <UButton label="Низ меню" />
      </template>
    </UDashboardSidebar>
    <UDashboardPanel>
      <template #header>
        <UDashboardNavbar
          title="Шапка"
          data-testid="header"
        >
          <template #right>
            <UInput aria-label="поиск" />
          </template>
        </UDashboardNavbar>
      </template>
      <template #body>
        <UPopover>
          <UButton label="Список" />
          <template #content><UInput aria-label="в списке" /></template>
        </UPopover>
        <UButton
          v-for="(_, name) in WINDOWS"
          :key="name"
          :label="name"
          @click="open = name"
        />
      </template>
      <template #footer>
        <UInput aria-label="сообщение" />
      </template>
    </UDashboardPanel>
    <UModal
      v-for="(look, name) in WINDOWS"
      :key="name"
      :open="open === name"
      :title="name"
      description="Строка под заголовком"
      v-bind="look"
      @update:open="open = undefined"
    >
      <template #body>
        <UInput
          aria-label="в окне"
          data-testid="field"
        />
      </template>
      <template #footer><UButton label="Сохранить" /></template>
    </UModal>
  </UDashboardGroup>
</template>
