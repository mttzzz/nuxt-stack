<script setup lang="ts">
/* WHAT THE PORTAL REMEMBERED: chips, each with its cross, and «Вернуть как было». */

import { useAppConfig } from 'nuxt/app'
import { computed, shallowRef } from 'vue'

import ProfileButton from '../button.vue'
import { useProfileContext } from '../context.ts'
import type { ChipsRow } from '../types.ts'
import { useQuestion } from '../use-window.ts'
import { useWrite } from '../use-write.ts'

const { row } = defineProps<{ row: ChipsRow }>()

const context = useProfileContext()
const { icons } = useAppConfig().ui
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
/* Whose write is under way: its button spins. */
const running = shallowRef<string>()

function remove(id: string, write: () => Promise<unknown>): void {
  if (isRunning.value) return
  running.value = id
  void run(write)
}
function reset(): void {
  const { reset: back } = row
  if (!back) return
  const write = () => remove('', back.run)
  if (back.question) ask(back.question, write)
  else write()
}
</script>

<template>
  <div>
    <div class="flex flex-wrap items-start gap-3">
      <div class="min-w-0 flex-1 basis-48">
        <p class="text-xs text-muted">{{ row.label }}</p>
        <p
          v-if="row.hint"
          class="mt-0.5 text-xs text-muted"
        >
          {{ row.hint }}
        </p>
        <ul
          class="mt-1.5 flex flex-wrap gap-1.5 rounded-md transition-colors duration-700 motion-reduce:transition-none"
          :class="isLit && 'bg-primary/15'"
          :aria-label="row.label"
        >
          <li
            v-for="chip in row.items"
            :key="chip.id"
            class="flex max-w-full items-center gap-0.5 rounded-md bg-elevated ps-2.5 text-sm text-highlighted ring ring-accented"
            :class="chip.remove && !context.isVisit.value ? 'pe-0.5' : 'py-1 pe-2.5'"
          >
            <span class="min-w-0 wrap-anywhere">{{ chip.label }}</span>
            <ProfileButton
              v-if="chip.remove && !context.isVisit.value"
              size="xs"
              color="neutral"
              variant="ghost"
              :icon="icons.close"
              :is-busy="isRunning && running === chip.id"
              :aria-label="`Убрать: ${chip.label}`"
              @click="remove(chip.id, chip.remove)"
            />
          </li>
        </ul>
      </div>
      <ProfileButton
        v-if="row.reset && !context.isVisit.value"
        size="sm"
        color="neutral"
        variant="outline"
        :label="row.reset.label"
        :is-busy="isRunning && running === ''"
        :aria-label="`${row.reset.label}: ${row.label}`"
        @click="reset"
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
