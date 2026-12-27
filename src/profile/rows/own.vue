<script setup lang="ts">
/* A BLOCK OF THE PORTAL. In a visit its controls are off: `fieldset disabled` leaves it readable and its links alive, unlike `inert`. */

import { useProfileContext } from '../context.ts'
import type { OwnRow } from '../types.ts'

const { row, title } = defineProps<{
  row: OwnRow
  /** Of the section: a block named as it needs no name of its own. */ title: string
}>()

const context = useProfileContext()
</script>

<template>
  <div>
    <p
      v-if="row.label !== title"
      class="mb-2 text-xs text-muted"
    >
      {{ row.label }}
    </p>
    <fieldset
      class="m-0 min-w-0 border-0 p-0"
      :disabled="context.isVisit.value"
    >
      <slot />
    </fieldset>
  </div>
</template>
