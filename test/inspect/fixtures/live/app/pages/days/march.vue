<script setup lang="ts">
/* Honest, and has nothing to show: whatever row is changed, it is of another month. */
const { data } = useLive('days/march', [{ table: 'shifts', days: ['2027-03-01', '2027-03-31'] }])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
