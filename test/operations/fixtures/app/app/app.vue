<script setup lang="ts">
import { useOperation } from '@mttzzz/nuxt-stack/operations/client'
import { ref } from 'vue'

const { run, isRunning } = useOperation()
const shown = ref('')

async function order() {
  shown.value = ''
  const input = { name: 'со страницы', delayMs: 1500 }
  try {
    const answer = await run(input, (headers) => $fetch('/api/orders', { method: 'POST', headers, body: input }))
    shown.value = JSON.stringify(answer)
  } catch {
    shown.value = 'обрыв'
  }
}
</script>

<template>
  <button
    :disabled="isRunning"
    @click="order"
  >
    Заказать
  </button>
  <output>{{ shown }}</output>
</template>
