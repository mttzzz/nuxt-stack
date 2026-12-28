<script setup lang="ts">
const { data } = useLive('paid', ['claims'])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
