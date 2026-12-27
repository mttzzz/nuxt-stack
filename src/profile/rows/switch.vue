<script setup lang="ts">
/* A SWITCH OF A SECTION: its label and hint on the left, a press anywhere on the line switches. */

import SwitchControl from '../switch-control.vue'
import type { SwitchRow } from '../types.ts'

const { row } = defineProps<{ row: SwitchRow }>()
</script>

<template>
  <SwitchControl :row="row">
    <span class="block text-sm font-medium text-highlighted">{{ row.label }}</span>
    <span
      v-if="row.hint"
      class="mt-0.5 block text-sm text-muted"
      >{{ row.hint }}</span
    >
  </SwitchControl>
</template>
