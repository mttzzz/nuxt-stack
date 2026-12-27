<script setup lang="ts">
/* ONE BUTTON: «Подключить этот браузер»; asked first when the press cannot be taken back. */

import { computed } from 'vue'

import { UIcon } from '#components'

import ProfileButton from '../button.vue'
import { useProfileContext } from '../context.ts'
import type { ActionRow } from '../types.ts'
import { useQuestion } from '../use-window.ts'
import { useWrite } from '../use-write.ts'

const { row } = defineProps<{ row: ActionRow }>()

const context = useProfileContext()
const isLit = computed(() => context.saved.value === row.id)
const { isRunning, failure, run } = useWrite(() => row.id, 'Не получилось. Попробуйте ещё раз')
const {
  component: Question,
  isOpen,
  asked,
  ask,
  yes,
  failure: unopened,
} = useQuestion(() => import('../question-window.vue'))

const write = () => run(() => row.run())
function press(): void {
  if (row.question) ask(row.question, write)
  else void write()
}
</script>

<template>
  <div>
    <div class="flex flex-wrap items-center gap-3">
      <UIcon
        v-if="row.icon"
        :name="row.icon"
        class="size-5 shrink-0 text-toned"
      />
      <div class="min-w-0 flex-1 basis-40">
        <p
          :class="
            row.value
              ? 'text-xs text-muted'
              : ['text-sm font-medium text-highlighted', isLit && 'rounded-md bg-primary/15']
          "
        >
          {{ row.label }}
        </p>
        <p
          v-if="row.value"
          class="mt-0.5 rounded-md text-sm font-medium wrap-anywhere text-highlighted transition-colors duration-700 motion-reduce:transition-none"
          :class="isLit && 'bg-primary/15'"
        >
          {{ row.value }}
        </p>
        <p
          v-if="row.hint"
          class="mt-0.5 text-xs text-pretty text-muted"
        >
          {{ row.hint }}
        </p>
      </div>
      <ProfileButton
        v-if="!context.isVisit.value"
        color="neutral"
        variant="outline"
        :label="row.button"
        :is-busy="isRunning"
        @click="press"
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
