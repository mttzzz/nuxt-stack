<script setup lang="ts">
import PersonAvatar from '@mttzzz/nuxt-stack/avatars/person'
import ProfileBoard from '@mttzzz/nuxt-stack/profile/board'

import { write } from '../data/control'
import { currentPortal } from '../data/current'

const portal = currentPortal()
const route = useRoute()
const account = ref<string>()
const sections = computed(() =>
  account.value === 'company' && portal.company
    ? portal.sections.map((section) => (section.id === portal.company!.id ? portal.company! : section))
    : portal.sections,
)
const isVisit = computed(() => route.query.visit !== undefined)
const exit = write('exit')
const PRICES = [
  { months: '1 месяц', price: '49 BYN' },
  { months: '6 месяцев', price: '264 BYN' },
]
</script>

<template>
  <ProfileBoard
    v-model:account="account"
    :person="portal.person"
    :sections="sections"
    :accounts="portal.accounts"
    :chat="portal.chat && useRuntimeConfig().public.hasVoice"
    :exit="isVisit ? undefined : exit"
  >
    <template #row-plans>
      <div class="grid grid-cols-2 gap-2">
        <UButton
          v-for="plan in PRICES"
          :key="plan.months"
          color="neutral"
          variant="outline"
          class="flex-col items-start"
        >
          <span class="text-xs text-toned">{{ plan.months }}</span>
          <span class="font-semibold">{{ plan.price }}</span>
        </UButton>
      </div>
    </template>
    <template #row-memory>
      <p class="text-sm text-highlighted">Работаю в косметической компании, пишу тексты для карточек товара.</p>
    </template>
    <template #row-card="{ isTile }">
      <div
        class="flex items-center gap-3 rounded-xl bg-elevated/50 p-3"
        :data-own="isTile ? 'tile' : 'open'"
      >
        <PersonAvatar
          :name="portal.person.name"
          :size="48"
        />
        <div class="min-w-0">
          <p class="truncate font-medium text-highlighted">{{ portal.person.name }}</p>
          <p class="text-sm text-toned">Ваш дизайнер</p>
          <p class="text-sm text-muted">Здесь был бы телефон</p>
        </div>
      </div>
    </template>
  </ProfileBoard>
</template>
