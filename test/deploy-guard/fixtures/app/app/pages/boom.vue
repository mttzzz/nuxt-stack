<script lang="ts">
/* Чанк загрузился, а модуль падает при исполнении — для Vite это то же событие `vite:preloadError`. */
const runtime = globalThis as unknown as { missing: { bytes: () => void } }
runtime.missing.bytes()

export default {}
</script>

<template>
  <div>не отрисуется</div>
</template>
