<script setup lang="ts">
/* ONE THING OF A LIST, two lines of it: ending it waits and fails by itself. */

import { computed } from 'vue'

import { UIcon } from '#components'

import ProfileButton from '../button.vue'
import type { ListItem, ProfileQuestion } from '../types.ts'
import { useQuestion } from '../use-window.ts'
import { useWrite } from '../use-write.ts'

const { item, endLabel, question, canEnd } = defineProps<{
  item: ListItem
  endLabel: string
  question?: ((item: ListItem) => ProfileQuestion) | undefined
  canEnd: boolean
}>()

const { isRunning, failure, run } = useWrite(() => item.id, 'Не получилось. Попробуйте ещё раз')
const {
  component: Question,
  isOpen,
  asked,
  ask,
  yes,
  failure: unopened,
} = useQuestion(() => import('../question-window.vue'))
/* «в сети» of another one stands in its second line; «это устройство» at the side, where its button would be. */
const second = computed(() =>
  [item.detail, item.isThis ? undefined : item.badge].filter((part) => part !== undefined).join(' · '),
)
const name = computed(() => [item.label, second.value].filter(Boolean).join(', '))

function press(): void {
  const { end } = item
  if (!end) return
  if (question) ask(question(item), () => run(end))
  else void run(end)
}
</script>

<template>
  <li class="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
    <span
      v-if="item.icon"
      class="relative grid size-10 shrink-0 place-items-center rounded-xl"
      :class="item.isThis ? 'bg-primary/10 text-primary ring ring-primary/30' : 'bg-elevated text-toned'"
      aria-hidden="true"
    >
      <UIcon
        :name="item.icon"
        class="size-5"
      />
      <span
        v-if="item.badge && !item.isThis"
        class="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-success ring-2 ring-default"
      />
    </span>
    <span class="min-w-0 flex-1">
      <span class="block text-sm font-medium wrap-anywhere text-highlighted">{{ item.label }}</span>
      <span
        v-if="second"
        class="block text-sm wrap-anywhere text-muted"
        >{{ second }}</span
      >
    </span>
    <span
      v-if="item.isThis"
      class="shrink-0 text-sm text-highlighted"
      >{{ item.badge }}</span
    >
    <ProfileButton
      v-else-if="item.end && canEnd"
      size="sm"
      color="neutral"
      variant="outline"
      :label="endLabel"
      :is-busy="isRunning"
      :aria-label="`${endLabel}: ${name}`"
      @click="press"
    />
    <p
      v-if="failure ?? unopened"
      role="alert"
      class="basis-full text-sm text-error"
      :class="item.icon && 'ps-13'"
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
  </li>
</template>
