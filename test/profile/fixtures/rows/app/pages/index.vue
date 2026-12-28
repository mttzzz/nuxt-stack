<script setup lang="ts">
/* Every section of the profile under each other, each as the frame would show it: the rows come from the network, as in an opened tile.
   `?visit` is an «enter as» visit; `?only=<id>` leaves one section; `?loading` and `?broken` put one whose data are on their way or did
   not come in their place. `?frame` shows only the section of the address, as a tile does, and buttons that open it for typing. */
import { computed, defineAsyncComponent } from 'vue'

import { provideProfile } from '../../node_modules/@mttzzz/nuxt-stack/src/profile/context.ts'
import type { ProfileSection } from '../../node_modules/@mttzzz/nuxt-stack/src/profile/types.ts'
import { sectionsOf } from '../sections.ts'
import { write } from '../stand.ts'

const Rows = defineAsyncComponent(() => import('../../node_modules/@mttzzz/nuxt-stack/src/profile/rows.vue'))

const route = useRoute()
const context = provideProfile(
  computed(() => route.query.visit !== undefined),
  (id) => sectionsOf().some((section) => section.id === id),
  () => 'anna@example.com',
  () => false,
)
const isFrame = computed(() => route.query.frame !== undefined)
const ASKS = [
  ['Указать телефон', 'contacts', 'phone'],
  ['Сменить почту', 'contacts', 'email'],
  ['Придумать пароль', 'security', 'password'],
] as const

const sections = computed<ProfileSection[]>(() => {
  if (route.query.loading !== undefined) {
    return [{ id: 'wait', title: 'Ждём', icon: 'i-lucide-clock', rows: [], isLoading: true }]
  }
  if (route.query.broken !== undefined) {
    return [
      {
        id: 'broken',
        title: 'Не пришло',
        icon: 'i-lucide-unplug',
        rows: [],
        failure: { text: 'Не удалось загрузить подписку', retry: () => write('retry') },
      },
    ]
  }
  const all = sectionsOf()
  if (isFrame.value) return all.filter(({ id }) => id === context.section.value)
  return typeof route.query.only === 'string' ? all.filter(({ id }) => id === route.query.only) : all
})
const pressed = () => write('own')
</script>

<template>
  <main class="mx-auto flex w-full max-w-lg flex-col gap-4 p-4">
    <h1 class="text-xl font-semibold text-highlighted">Профиль</h1>
    <div
      v-if="isFrame"
      class="flex flex-wrap gap-2"
    >
      <UButton
        v-for="[label, section, row] in ASKS"
        :key="row"
        :label="label"
        class="max-sm:min-h-10"
        @click="context.open(section, row, true)"
      />
    </div>
    <section
      v-for="section in sections"
      :key="section.id"
      :aria-label="section.title"
      :data-section="section.id"
      class="rounded-2xl px-5 py-3 ring ring-default"
    >
      <h2 class="text-sm font-semibold text-highlighted">{{ section.title }}</h2>
      <Rows :section="section">
        <template #row-card="{ isTile }">
          <div class="flex flex-wrap items-center gap-3 rounded-xl bg-elevated p-3">
            <p class="text-sm text-highlighted">{{ isTile ? 'На плитке' : 'Игорь Орлов, ваш дизайнер' }}</p>
            <UButton
              label="Кнопка портала"
              color="neutral"
              variant="outline"
              class="max-sm:min-h-10"
              @click="pressed"
            />
            <ULink
              to="/blank"
              class="text-sm text-default underline max-sm:min-h-10 max-sm:content-center"
              >Ссылка портала</ULink
            >
          </div>
        </template>
      </Rows>
    </section>
  </main>
</template>
