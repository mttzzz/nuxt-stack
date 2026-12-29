<script setup lang="ts">
/* Honest, and has nothing to show: whatever row is changed, it is of another office. */
const { data } = useLive('offices/west', [{ table: 'visits', of: 'group/office-west' }])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
