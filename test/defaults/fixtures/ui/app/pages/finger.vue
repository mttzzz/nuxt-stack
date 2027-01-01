<script setup lang="ts">
/* Everything a finger presses, each with its neighbours. */
import SearchField from '@mttzzz/nuxt-stack/search-field'
import SidebarMenu from '@mttzzz/nuxt-stack/sidebar/menu'
import SidebarTop from '@mttzzz/nuxt-stack/sidebar/top'

const SIZES = ['xs', 'sm', 'md', 'lg', 'xl'] as const
const FRUIT = ['Яблоко', 'Груша', 'Слива']
const ACTIONS = FRUIT.map((label) => ({ label, icon: 'i-lucide-x' }))
const TABS = FRUIT.map((label) => ({ label, value: label }))
const MENU = [
  { label: 'Главная', icon: 'i-lucide-x', to: '/finger' },
  {
    label: 'Справочники',
    icon: 'i-lucide-menu',
    defaultOpen: true,
    children: [
      { label: 'Страны', to: '/finger?page=countries' },
      { label: 'Валюты', to: '/finger?page=money' },
    ],
  },
]
const isOpen = ref(false)
const sought = ref('177')
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar
      collapsible
      data-testid="sidebar"
    >
      <template #header="{ collapsed }">
        <SidebarTop :collapsed="collapsed" />
      </template>
      <template #default="{ collapsed }">
        <SidebarMenu
          :items="MENU"
          :collapsed="collapsed"
        />
      </template>
    </UDashboardSidebar>
    <UDashboardPanel>
      <template #header>
        <UDashboardNavbar
          title="Шапка"
          data-testid="header"
        >
          <template #leading>
            <UButton
              icon="i-lucide-arrow-left"
              size="xs"
              variant="ghost"
              aria-label="Назад"
            />
          </template>
          <template #right>
            <UTooltip text="Обновить">
              <UButton
                icon="i-lucide-x"
                size="sm"
                aria-label="Обновить"
              />
            </UTooltip>
            <UButton
              icon="i-lucide-x"
              size="sm"
              aria-label="Скачать"
            />
            <UButton
              icon="i-lucide-plus"
              label="Создать"
            />
          </template>
        </UDashboardNavbar>
        <UDashboardToolbar data-testid="toolbar">
          <UButton label="Сегодня" />
          <UButton label="Неделя" />
          <UToggleGroup
            :items="TABS"
            default-value="Груша"
            size="md"
          />
        </UDashboardToolbar>
        <UDashboardToolbar data-testid="toolbar-own">
          <SearchField
            v-model="sought"
            placeholder="Найти заказ"
          />
          <USwitch
            size="xs"
            aria-label="Только мои"
          />
        </UDashboardToolbar>
      </template>
      <template #body>
        <UTabs
          v-for="variant in ['pill', 'link'] as const"
          :key="variant"
          :items="TABS"
          :variant="variant"
          :content="false"
          :data-testid="variant"
        />
        <UTabs
          :items="TABS"
          orientation="vertical"
          :content="false"
          data-testid="vertical"
        />
        <UListbox
          v-for="size in SIZES"
          :key="size"
          :items="ACTIONS"
          :size="size"
          class="flex-none"
          :data-testid="`list-${size}`"
        />
        <UListbox
          :items="ACTIONS"
          virtualize
          class="h-40 flex-none"
          data-testid="list-virtual"
        />
        <!-- A project with rows of its own height. -->
        <UListbox
          :items="ACTIONS"
          :ui="{ item: 'py-0.5' }"
          class="flex-none"
          data-testid="list-own"
        />
        <div
          class="flex flex-col gap-3 p-3"
          data-testid="switches"
        >
          <USwitch
            v-for="size in SIZES"
            :key="size"
            :size="size"
            :aria-label="`Уведомлять ${size}`"
          />
        </div>
        <USelect
          :items="FRUIT"
          aria-label="Простой"
        />
        <USelectMenu
          :items="FRUIT"
          aria-label="С поиском"
        />
        <UDropdownMenu :items="ACTIONS"><UButton label="Меню" /></UDropdownMenu>
        <UButton
          label="Окно"
          @click="isOpen = true"
        />
      </template>
    </UDashboardPanel>
    <UModal
      v-model:open="isOpen"
      title="Окно"
    >
      <template #footer>
        <UButton
          label="Отмена"
          color="neutral"
          variant="outline"
        />
        <UButton label="Удалить" />
      </template>
    </UModal>
  </UDashboardGroup>
</template>
