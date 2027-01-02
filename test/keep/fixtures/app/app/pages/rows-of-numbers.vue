<script setup lang="ts">
const state = reactive({ rows: [{ sum: 100 }, { sum: 200 }] })
</script>

<template>
  <UForm
    :state="state"
    @submit="() => {}"
  >
    <UFormField
      v-for="(row, index) in state.rows"
      :key="index"
      :label="`Сумма ${index + 1}`"
      :name="`rows.${index}.sum`"
      ><UInputNumber v-model="row.sum"
    /></UFormField>
  </UForm>
</template>
