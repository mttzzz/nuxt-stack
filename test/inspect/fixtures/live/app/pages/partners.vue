<script setup lang="ts">
const { data } = useLive('partners', ['partners'])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
