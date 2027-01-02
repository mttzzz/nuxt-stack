<script setup lang="ts">
/* A page that does not wait for the session. */
const state = reactive({ name: '' })
</script>

<template>
  <UForm
    :state="state"
    @submit="() => {}"
    ><UInput
      v-model="state.name"
      aria-label="Название"
  /></UForm>
</template>
