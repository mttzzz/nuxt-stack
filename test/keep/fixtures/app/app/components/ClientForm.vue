<script setup lang="ts">
/* Filled from its props, and not made anew when they change. */
const { clientId } = defineProps<{ clientId: number }>()
const NAMES: Record<number, string> = { 1: 'Первый', 2: 'Второй' }
const state = reactive({ name: NAMES[clientId] ?? '', note: '' })
watch(
  () => clientId,
  () => Object.assign(state, { name: NAMES[clientId], note: '' }),
)
</script>

<template>
  <UForm
    :state="state"
    @submit="() => {}"
  >
    <UInput
      v-model="state.name"
      aria-label="Имя клиента"
    />
    <UInput
      v-model="state.note"
      aria-label="О клиенте"
    />
  </UForm>
</template>
