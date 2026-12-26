<script setup lang="ts">
import SidebarMenu from '@mttzzz/nuxt-stack/sidebar/menu'
import SidebarTop from '@mttzzz/nuxt-stack/sidebar/top'

interface Entry {
  label: string
  icon?: string
  to?: string
  note?: string
  exact?: boolean
  active?: boolean
  defaultOpen?: boolean
  badge?: number | string | { label: string }
  slot?: string
  onSelect?: () => void
  children?: Entry[]
}

/* Catch-all, so that every entry leads to a page; the query picks a variant of the project. The key keeps the sidebar over a navigation,
   as a layout would. */
definePageMeta({ key: 'menu' })
const route = useRoute()
const chosen = ref<string[]>([])
const changes = ref(0)

const GROUPS: Entry[] = [
  { label: 'Главная', icon: 'i-lucide-x', to: '/menu' },
  { label: 'Заявки', icon: 'i-lucide-check', to: '/menu/claims', badge: 12 },
  { label: 'Черновики', icon: 'i-lucide-x', to: '/menu/drafts', badge: 0 },
  {
    label: 'Проекты',
    icon: 'i-lucide-menu',
    defaultOpen: true,
    children: [
      { label: 'Все проекты', to: '/menu/projects' },
      {
        label: 'Консалтинг',
        children: [
          { label: 'Договоры', to: '/menu/contracts', note: 'новое' },
          {
            label: 'Шаблоны',
            children: [{ label: 'Письма', to: '/menu/letters', onSelect: () => chosen.value.push('Письма') }],
          },
          { label: 'Акты', to: '/menu/acts' },
        ],
      },
      { label: 'Архив', to: '/menu/archive', badge: 3 },
    ],
  },
  {
    label: 'Справочники',
    icon: 'i-lucide-menu',
    children: [
      { label: 'Пути', to: '/menu/ways', badge: { label: 'бета' }, children: [{ label: 'Реки', to: '/menu/rivers' }] },
      { label: 'Страны', to: '/menu/countries', exact: true },
      { label: 'На сайт', to: '/' },
    ],
  },
  {
    label: 'Своя',
    icon: 'i-lucide-menu',
    active: true,
    slot: 'own',
    children: [{ label: 'Настройки', to: '/menu/settings' }],
  },
]
/* Two lists and no group. */
const PLAIN: Entry[][] = [GROUPS.slice(0, 2), GROUPS.slice(2, 3)]
/* The same entries under the key of another name. */
const titled = ({ label, children, ...rest }: Entry): object => ({
  ...rest,
  title: label,
  children: children?.map(titled),
})
const NESTED: Entry[] = [
  {
    label: 'Словари',
    icon: 'i-lucide-menu',
    children: [
      { label: 'Цвета', children: [{ label: 'Краски', to: '/menu/paints', badge: '9+' }] },
      { label: 'Размеры', children: [{ label: 'Обувь', to: '/menu/shoes' }] },
    ],
  },
]
const items = computed(() => {
  if (route.query.plain) return PLAIN
  if (route.query.nested) return NESTED
  return route.query.key ? GROUPS.map(titled) : GROUPS
})
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar
      id="menu"
      collapsible
      data-testid="ours"
    >
      <template #header="{ collapsed }">
        <SidebarTop :collapsed="collapsed" />
      </template>
      <template #default="{ collapsed }">
        <SidebarMenu
          :items="items"
          :collapsed="collapsed"
          :label-key="route.query.key ? 'title' : undefined"
          @update:model-value="changes += 1"
        >
          <template
            v-if="route.query.own"
            #item-content="{ item }"
          >
            <p class="p-2">своё: {{ item.label }}</p>
          </template>
          <template
            v-if="route.query.note"
            #item-label="{ item }"
          >
            {{ item.label }}
            <em v-if="item.note">{{ item.note }}</em>
          </template>
        </SidebarMenu>
      </template>
    </UDashboardSidebar>
    <UDashboardPanel>
      <template #body>
        <output data-testid="chosen">{{ chosen.join() }}</output>
        <output data-testid="changes">{{ changes }}</output>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
