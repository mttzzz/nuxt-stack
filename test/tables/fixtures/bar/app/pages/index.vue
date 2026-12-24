<script setup lang="ts">
import { type FilterDefinition, useFilters } from '@mttzzz/nuxt-stack/tables'
import FilterBar from '@mttzzz/nuxt-stack/tables/filter-bar'

const STATUSES = ['Новая', 'В работе', 'Ждёт клиента', 'Согласование', 'Выполнена', 'Отменена']
/* Варианты, которые приезжают после открытия страницы. */
const tags = ref([{ label: 'первая метка', value: 'a' }])

const definitions: FilterDefinition[] = [
  {
    key: 'status',
    label: 'Статус',
    type: 'select',
    icon: 'i-lucide-circle-dot',
    category: 'Заявка',
    options: STATUSES.map((label, index) => ({ label, value: index + 1 })),
  },
  {
    key: 'manager',
    label: 'Менеджер',
    type: 'select',
    icon: 'i-lucide-user',
    category: 'Заявка',
    asyncOptions: { endpoint: '/api/people', initialLimit: 3, searchDebounce: 50 },
  },
  { key: 'tag', label: 'Метка', type: 'select', category: 'Заявка', options: tags },
  { key: 'created', label: 'Дата создания', type: 'date-range', icon: 'i-lucide-calendar', category: 'Даты' },
  { key: 'closed', label: 'Дата закрытия', type: 'date-range', icon: 'i-lucide-calendar-check', category: 'Даты' },
  {
    key: 'sum',
    label: 'Сумма',
    type: 'number-range',
    icon: 'i-lucide-banknote',
    category: 'Деньги',
    numberLabel: 'руб.',
  },
  { key: 'qty', label: 'Количество', type: 'number', category: 'Деньги' },
  { key: 'paid', label: 'Оплачено', type: 'boolean', icon: 'i-lucide-check', category: 'Деньги' },
  { key: 'note', label: 'Комментарий', type: 'text', icon: 'i-lucide-message-square' },
]
const route = useRoute()
const filters = useFilters(definitions, { route })
const presetAs = route.query.presets === 'days' ? 'days' : 'token'
</script>

<template>
  <div class="p-3">
    <div class="border-default flex items-center gap-3 border-b pb-3">
      <UInput
        class="w-32 shrink-0"
        size="sm"
        placeholder="Найти в списке"
        aria-label="Найти в списке"
      />
      <FilterBar
        v-if="route.query.vanish !== '1' || filters.activeTokens.value.length > 0"
        :filters="filters"
        :preset-as="presetAs"
        :can-add="route.query.window !== '1'"
      />
    </div>
    <pre
      class="break-all whitespace-pre-wrap"
      data-testid="query"
      >{{ JSON.stringify(filters.apiFilters.value) }}</pre>
    <UButton
      label="Добавить метку"
      @click="tags = [...tags, { label: 'вторая метка', value: 'b' }]"
    />
    <UButton
      label="Убрать метки"
      @click="tags = []"
    />
    <UButton
      label="Переименовать метки"
      @click="tags = tags.map(({ value }) => ({ label: 'метка с очень длинным названием', value }))"
    />
  </div>
</template>
