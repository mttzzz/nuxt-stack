<script lang="ts">
/* The chunk loaded, but the module throws during execution: for Vite this is the same `vite:preloadError` event. */
const runtime = globalThis as unknown as { missing: { bytes: () => void } }
runtime.missing.bytes()

export default {}
</script>

<template>
  <div>не отрисуется</div>
</template>
