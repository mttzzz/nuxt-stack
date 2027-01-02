<script setup lang="ts">
/* Open without signing in. */
const state = reactive({ question: '' })
</script>

<template>
  <UForm
    :state="state"
    @submit="() => {}"
    ><UInput
      v-model="state.question"
      aria-label="Вопрос"
  /></UForm>
</template>
