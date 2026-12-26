<script setup lang="ts">
/* A WINDOW TO CHOOSE AN ENTRY: the update that fulfilled a message, or the one to announce. */

import { UModal } from '#components'

import EntryList from './entry-list.vue'
import type { NewsEntry } from './types.ts'

defineProps<{ title: string; description: string }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ pick: [entry: NewsEntry] }>()

function pick(entry: NewsEntry): void {
  open.value = false
  emit('pick', entry)
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="title"
    :description="description"
  >
    <template #body>
      <EntryList @pick="pick" />
    </template>
  </UModal>
</template>
