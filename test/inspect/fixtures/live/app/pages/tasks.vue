<script setup lang="ts">
const { data } = useLive('tasks', ['tasks', 'people'])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
