<script setup lang="ts">
/* THE QUIET WORD AT A FORM: what was not finished here, or where its filled fields come from, and the ways out. Nothing is drawn while there is
   nothing to say, and the words come with their own code. */

import { type Component, onMounted, shallowRef, useTemplateRef, watch } from 'vue'

import { importQuietly } from '../sentry/runtime/utils/quiet-import.ts'
import { keeping, type Late } from './keepers.ts'
import type { KeptWork } from './types.ts'

const { of } = defineProps<{ of: KeptWork }>()

const isTold = (): boolean =>
  of.isOffered || of.isReturned || of.isSent || of.hasGaps || of.isOutdated || of.files.length > 0

const place = useTemplateRef('place')
const words = shallowRef<Component>()
const late = shallowRef<Late>()

async function load(): Promise<void> {
  try {
    late.value = await keeping.late
    words.value = (await importQuietly(() => import('./note-words.vue'))).default
  } catch {
    /* Nothing is said, and nothing was touched. */
  }
}

/* A screen reader hears what changes in a region it knows already. */
const HEARD_MS = 100
onMounted(() => {
  watch(
    isTold,
    (isSaid) => {
      if (isSaid && !words.value) setTimeout(load, HEARD_MS)
    },
    { immediate: true },
  )
})
</script>

<template>
  <!-- Empty, it takes no room between the fields. -->
  <div
    ref="place"
    class="empty:absolute"
    role="status"
    data-kept-word
  >
    <component
      :is="words"
      v-if="words && late && place && isTold()"
      :of="of"
      :place="place"
      :late="late"
    />
  </div>
</template>
