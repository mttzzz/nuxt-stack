<script setup lang="ts">
import PersonAvatar from '@mttzzz/nuxt-stack/avatars/person'
import ProfileBoard from '@mttzzz/nuxt-stack/profile/board'

import { write } from '../data/control'
import { currentPortal } from '../data/current'

const portal = currentPortal()
const route = useRoute()
const account = ref<string>()
/* `?main=devices` names the main section of the portal. */
/* `?hushed`: the words of a failure are for the opened section alone, as of a portal that leaves the tile to the strip. */
const sections = computed(() =>
  shown.value.map((section) => ({
    ...section,
    ...(section.id === route.query.main && { isMain: true }),
    ...(route.query.hushed !== undefined &&
      section.failure &&
      section.id !== route.query.section && { failure: undefined, isLoading: true }),
  })),
)
const shown = computed(() =>
  account.value === 'company' && portal.company
    ? portal.sections.map((section) => (section.id === portal.company!.id ? portal.company! : section))
    : portal.sections,
)
/* `?nameless`: a person who has not given a name. `?phoneless`: nor the phone the portal needs. */
const person = computed(() => ({
  ...portal.person,
  ...(route.query.nameless !== undefined && { name: '' }),
  /* `?surname=`: a word that is long for the place beside «Выйти». */
  ...(typeof route.query.surname === 'string' && { name: `${route.query.surname} Анна` }),
  ...(route.query.phoneless !== undefined && {
    facts: portal.person.facts?.map((fact) =>
      fact.id === 'phone' && fact.kind === 'text' && fact.value !== '+375 29 111-11-11'
        ? { ...fact, value: '', needed: 'Складу некуда позвонить' }
        : fact,
    ),
  }),
}))
const isVisit = computed(() => route.query.visit !== undefined)
const exit = write('exit')
/* `?late`: the data of the person come after the page itself is on the screen, as from a query. */
const isThere = shallowRef(route.query.late === undefined)
onMounted(() => setTimeout(() => (isThere.value = true), 100))
const PRICES = [
  { months: '1 месяц', price: '49 BYN' },
  { months: '6 месяцев', price: '264 BYN' },
]
</script>

<template>
  <ProfileBoard
    v-if="isThere"
    v-model:account="account"
    :person="person"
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
