<script setup lang="ts">
const { data } = useLive('offices/north', [{ table: 'visits', of: 'group/office-north' }])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
