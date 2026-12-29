<script setup lang="ts">
const { data } = useLive('days/december', [{ table: 'shifts', days: ['2026-12-01', '2026-12-31'] }])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
