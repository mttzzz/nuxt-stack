<script setup lang="ts">
const { data } = useLive('looks', ['looks'])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
