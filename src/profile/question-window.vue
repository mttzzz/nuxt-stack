<script setup lang="ts">
/* THE QUESTION BEFORE WHAT CANNOT BE TAKEN BACK. The focus stands on «Отмена»: an Enter pressed in passing ends nothing. */

import { useTemplateRef } from 'vue'

import { UModal } from '#components'

import ProfileButton from './button.vue'
import type { ProfileQuestion } from './types.ts'

const { question } = defineProps<{ question: ProfileQuestion }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ yes: [] }>()

const cancel = useTemplateRef<{ $el: HTMLElement }>('cancel')
function onOpenAutoFocus(event: Event): void {
  event.preventDefault()
  cancel.value?.$el.focus()
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="question.title"
    :description="question.text"
    :close="{ 'aria-label': 'Закрыть' }"
    :content="{ onOpenAutoFocus }"
    :ui="{
      content: 'sm:max-w-md',
      footer: 'flex-wrap justify-end gap-2',
      close: 'max-sm:size-10 pointer-coarse:size-10',
    }"
  >
    <template #footer>
      <ProfileButton
        ref="cancel"
        color="neutral"
        variant="ghost"
        label="Отмена"
        @click="open = false"
      />
      <ProfileButton
        color="error"
        :label="question.yes"
        @click="emit('yes')"
      />
    </template>
  </UModal>
</template>
