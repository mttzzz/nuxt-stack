<script setup lang="ts">
const { data } = useLive('offices/north?wrong', [{ table: 'visits', of: 'group/office-south' }])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
