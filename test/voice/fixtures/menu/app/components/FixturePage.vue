<script setup lang="ts">
import { openVoice } from '@mttzzz/nuxt-stack/voice/client'
import { useQuery } from '@tanstack/vue-query'

/* A portal's pages read through vue-query: its code is theirs, not the menu's. */
useQuery({ queryKey: ['fixture'], queryFn: () => null, enabled: false })
const route = useRoute()
const TITLES: Record<string, string> = {
  '/': 'Главная',
  '/orders': 'Заявки',
  '/transactions': 'Транзакции',
  '/documents': 'Документы',
  '/updates': 'Все обновления',
  '/profile': 'Профиль',
}
const title = computed(() => TITLES[route.path] ?? 'Страница')
const ROWS = [
  ['26 дек., 17:00', 'Оплата по счёту 1204', '1 250,00'],
  ['26 дек., 16:01', 'Возврат по заявке 318', '80,00'],
  ['26 дек., 15:02', 'Оплата по счёту 1203', '640,50'],
  ['26 дек., 14:03', 'Оплата по счёту 1201', '312,00'],
  ['26 дек., 13:04', 'Комиссия банка', '4,20'],
]
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="title" />
    </template>
    <template #body>
      <!-- `?own`: a portal with a button of its own, to a message when it names one. -->
      <UButton
        v-if="route.query.own !== undefined"
        label="Своя кнопка"
        class="self-start"
        @click="openVoice(Number(route.query.own) || undefined)"
      />
      <ul class="divide-y divide-default text-sm text-muted">
        <li
          v-for="[when, what, sum] in ROWS"
          :key="what"
          class="flex gap-4 py-3"
        >
          <span class="w-28 shrink-0 tabular-nums">{{ when }}</span>
          <span class="min-w-0 flex-1 truncate text-default">{{ what }}</span>
          <span class="tabular-nums">{{ sum }}</span>
        </li>
      </ul>
    </template>
  </UDashboardPanel>
</template>
