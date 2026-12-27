<script setup lang="ts">
/* THINGS WITH A BUTTON EACH: devices, browsers, programs. The one the person is at stands first; all the others can be ended at once, and
   another added. */

import { useAppConfig } from 'nuxt/app'
import { computed, shallowRef } from 'vue'

import { plural } from '../../voice/amounts.ts'
import ProfileButton from '../button.vue'
import { useProfileContext } from '../context.ts'
import type { ListRow } from '../types.ts'
import { useQuestion } from '../use-window.ts'
import { useWrite } from '../use-write.ts'
import { LogOutIcon } from './icons.ts'
import ListItem from './list-item.vue'

const { row } = defineProps<{ row: ListRow }>()

const context = useProfileContext()
const { icons } = useAppConfig().ui
const items = computed(() => row.items.toSorted((a, b) => Number(b.isThis ?? false) - Number(a.isThis ?? false)))
const hasOthers = computed(() => row.items.some((item) => !item.isThis))
/* In a visit nothing is pressed but links: adding by a page stays. */
const add = computed(() => (row.add && (!context.isVisit.value || row.add.to !== undefined) ? row.add : undefined))
const others = computed(() => (!context.isVisit.value && hasOthers.value ? row.others : undefined))

const { isRunning, failure, run } = useWrite(() => row.id, 'Не получилось. Попробуйте ещё раз')
const {
  component: Question,
  isOpen,
  asked,
  ask,
  yes,
  failure: unopened,
} = useQuestion(() => import('../question-window.vue'))
function endOthers(): void {
  const all = others.value
  if (!all) return
  if (all.question) ask(all.question, () => run(all.end))
  else void run(all.end)
}

const isAdding = shallowRef(false)
async function press(): Promise<void> {
  if (isAdding.value) return
  isAdding.value = true
  try {
    await add.value?.run?.()
  } finally {
    isAdding.value = false
  }
}
</script>

<template>
  <div>
    <p class="flex items-baseline justify-between gap-3 text-xs text-muted">
      <span>{{ row.label }}</span>
      <span
        v-if="row.items.length > 0"
        class="shrink-0 tabular-nums"
        >{{ row.items.length }} {{ plural(row.items.length, row.nouns) }}</span
      >
    </p>
    <p
      v-if="row.hint"
      class="mt-0.5 text-xs text-muted"
    >
      {{ row.hint }}
    </p>
    <ul
      v-if="items.length > 0"
      class="mt-1.5 flex flex-col"
      :aria-label="row.label"
    >
      <ListItem
        v-for="item in items"
        :key="item.id"
        :item="item"
        :end-label="row.end ?? 'Убрать'"
        :question="row.question"
        :can-end="!context.isVisit.value"
      />
    </ul>
    <p
      v-else
      class="mt-2 text-sm text-toned"
    >
      {{ row.empty ?? 'Пока пусто' }}
    </p>

    <div
      v-if="add || others"
      class="mt-2 flex flex-wrap items-center gap-2"
    >
      <ProfileButton
        v-if="add"
        color="neutral"
        variant="outline"
        :icon="icons.plus"
        :label="add.label"
        :to="add.to"
        :is-busy="isAdding"
        @click="press"
      />
      <ProfileButton
        v-if="others"
        color="neutral"
        variant="outline"
        :icon="LogOutIcon"
        :label="others.label"
        :is-busy="isRunning"
        @click="endOthers"
      />
    </div>
    <p
      v-if="failure ?? unopened"
      role="alert"
      class="mt-1.5 text-sm text-error"
    >
      {{ failure ?? unopened }}
    </p>
    <component
      :is="Question"
      v-if="Question && asked"
      v-model:open="isOpen"
      :question="asked"
      @yes="yes"
    />
  </div>
</template>
