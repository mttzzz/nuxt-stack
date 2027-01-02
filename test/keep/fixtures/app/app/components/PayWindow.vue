<script setup lang="ts">
/* A window that writes money, as portals have it: its button stands in the footer, and it empties itself as it closes. `own`: the button does not go
   through the form at all. */
const { workspaceId, own = false } = defineProps<{ workspaceId: string; own?: boolean }>()
const open = defineModel<boolean>('open', { default: false })
const state = reactive({ sum: '', about: '' })
watch(open, (isOpen) => {
  if (!isOpen) Object.assign(state, { sum: '', about: '' })
})
const form = useTemplateRef<{ submit: () => Promise<void> }>('form')
async function pay(): Promise<void> {
  await writeClient({ ...state, workspaceId })
  open.value = false
}
function validate({ sum }: Partial<typeof state>) {
  return sum === '' ? [{ name: 'sum', message: 'Введите сумму' }] : []
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Пополнить баланс"
    description="Деньги"
  >
    <template #body>
      <UForm
        ref="form"
        :state="state"
        :validate="validate"
        class="space-y-4"
        @submit="pay"
      >
        <UFormField
          label="Сумма"
          name="sum"
          ><UInput
            v-model="state.sum"
            class="w-full"
        /></UFormField>
        <UFormField
          label="За что"
          name="about"
          ><UInput
            v-model="state.about"
            class="w-full"
        /></UFormField>
      </UForm>
    </template>
    <template #footer>
      <UButton
        label="Оплатить"
        @click="own ? pay() : form?.submit()"
      />
    </template>
  </UModal>
</template>
