<script setup lang="ts">
/* THE QUIET WORD AT A FORM: what was not finished here, or where its filled fields come from, and the ways out. Nothing is drawn while there is
   nothing to say. */

import { computed } from 'vue'

import { UButton } from '#components'

import { wordsOf } from './told.ts'
import type { KeptWork } from './types.ts'

const { of } = defineProps<{ of: KeptWork }>()

const words = computed(() => wordsOf(of))
</script>

<template>
  <div
    role="status"
    data-kept-word
  >
    <p
      v-for="{ text, ways } in words"
      :key="text"
      class="text-muted flex flex-wrap gap-x-4 text-sm text-pretty"
    >
      <span class="max-w-full truncate whitespace-normal">{{ text }}</span>
      <UButton
        v-for="{ label, go } in ways"
        :key="label"
        class="nuxt-stack-press text-default relative p-0 font-normal underline underline-offset-4"
        color="neutral"
        variant="link"
        :label="label"
        @click="go()"
      />
    </p>
  </div>
</template>
