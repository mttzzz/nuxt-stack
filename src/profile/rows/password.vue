<script setup lang="ts">
/* THE PASSWORD: a line of state and a window that changes it. */

import { computed, onMounted } from 'vue'

import ProfileButton from '../button.vue'
import { useProfileContext } from '../context.ts'
import type { PasswordRow } from '../types.ts'
import { useWindow } from '../use-window.ts'

const { row } = defineProps<{ row: PasswordRow }>()

const context = useProfileContext()
const isLit = computed(() => context.saved.value === row.id)
const { component: Window, isOpen, open, failure } = useWindow(() => import('../password-window.vue'))
onMounted(() => {
  if (!context.isVisit.value && context.isEditing.value && context.row.value === row.id) void open()
})
</script>

<template>
  <div>
    <div class="flex items-start gap-3">
      <div class="min-w-0 flex-1">
        <p class="text-xs text-muted">{{ row.label }}</p>
        <p
          class="mt-0.5 text-base/6 font-semibold tracking-[0.3em] text-highlighted"
          aria-hidden="true"
        >
          ••••••••
        </p>
        <p
          v-if="row.value"
          class="mt-0.5 rounded-md text-xs text-muted transition-colors duration-700 motion-reduce:transition-none"
          :class="isLit && 'bg-primary/15'"
        >
          {{ row.value }}
        </p>
        <p
          v-if="row.hint"
          class="mt-0.5 text-xs text-muted"
        >
          {{ row.hint }}
        </p>
      </div>
      <ProfileButton
        v-if="!context.isVisit.value"
        size="sm"
        color="neutral"
        variant="outline"
        label="Сменить"
        :aria-label="`Сменить: ${row.label}`"
        @click="open"
      />
    </div>
    <p
      v-if="failure"
      role="alert"
      class="mt-1.5 text-sm text-error"
    >
      {{ failure }}
    </p>
    <component
      :is="Window"
      v-if="Window"
      v-model:open="isOpen"
      :row="row"
    />
  </div>
</template>
