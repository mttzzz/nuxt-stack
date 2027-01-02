<script setup lang="ts">
/* A window of a project: its row comes as a prop, and its form is the same empty one for every row. */
defineProps<{ order: { id: number; title: string } }>()
const open = defineModel<boolean>('open', { default: false })
const state = reactive({ comment: '', isUrgent: false })
async function send(): Promise<void> {
  await writeClient({ ...state })
  Object.assign(state, { comment: '', isUrgent: false })
  open.value = false
}
watch(open, (isOpen) => {
  if (!isOpen) Object.assign(state, { comment: '', isUrgent: false })
})
</script>

<template>
  <UModal
    v-model:open="open"
    title="Комментарий"
    description="К заказу"
  >
    <template #body>
      <UForm
        :state="state"
        class="space-y-4"
        @submit="send"
      >
        <UFormField
          label="Комментарий"
          name="comment"
          ><UTextarea
            v-model="state.comment"
            class="w-full"
        /></UFormField>
        <USwitch
          v-model="state.isUrgent"
          label="Срочно"
        />
        <UButton
          type="submit"
          label="Отправить"
        />
      </UForm>
    </template>
  </UModal>
</template>
