<script setup lang="ts">
const { data } = useLive('teams', ['teams'])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
