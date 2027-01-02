<script setup lang="ts">
/* Two forms of one component, one at a time: `kind` says which, and no form has a name. */
const { kind } = defineProps<{ kind: string }>()
const first = reactive({ name: '', budget: '' })
const second = reactive({ name: '', budget: '', days: '' })
</script>

<template>
  <UModal
    title="Новый проект"
    description="Создание"
    ><UButton label="Новый проект" />
    <template #body>
      <UForm
        v-if="kind === 'first'"
        :state="first"
        @submit="() => {}"
        ><UInput
          v-model="first.budget"
          aria-label="Бюджет"
      /></UForm>
      <UForm
        v-else
        :state="second"
        @submit="() => {}"
        ><UInput
          v-model="second.budget"
          aria-label="Бюджет"
      /></UForm>
    </template>
  </UModal>
</template>
