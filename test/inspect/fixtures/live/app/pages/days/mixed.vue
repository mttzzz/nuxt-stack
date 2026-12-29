<script setup lang="ts">
/* It shows a shift of January too, and a message about one of December is no news of that. */
const { data } = useLive('days/mixed', [{ table: 'shifts', days: ['2026-12-01', '2026-12-31'] }])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
