<script setup lang="ts">
/* THE QUIET WORD AT A FORM: where its filled fields come from, and a way to throw them away. Nothing is drawn while nothing has come back. */

import { computed } from 'vue'

import { UButton } from '#components'

import { say } from '../words/keep/index.ts'
import type { KeptWork } from './types.ts'
import { isTold } from './work.ts'

const { of } = defineProps<{ of: KeptWork }>()

const words = computed(() => {
  if (!isTold(of)) return ''
  const { isReturned, hasGaps, files, isOutdated, isUnsure } = of
  return [
    isReturned && (hasGaps ? say.partly : say.returned),
    files.length > 0 && say.files(files.join(', ')),
    isOutdated && say.outdated,
    isUnsure && say.unsure,
  ]
    .filter(Boolean)
    .join(' ')
})
</script>

<template>
  <div role="status">
    <p
      v-if="words"
      class="text-muted text-sm text-pretty"
    >
      {{ words }}
      <span class="inline-flex flex-wrap gap-x-4">
        <UButton
          v-if="of.isOutdated"
          class="nuxt-stack-press text-default relative p-0 font-normal underline underline-offset-4"
          color="neutral"
          variant="link"
          :label="say.insist"
          @click="of.insist()"
        />
        <UButton
          v-if="of.isReturned"
          class="nuxt-stack-press text-default relative p-0 font-normal underline underline-offset-4"
          color="neutral"
          variant="link"
          :label="say.undo"
          @click="of.undo()"
        />
      </span>
    </p>
  </div>
</template>
