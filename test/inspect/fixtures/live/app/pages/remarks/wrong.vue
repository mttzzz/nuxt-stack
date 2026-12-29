<script setup lang="ts">
const { data } = useLive('remarks/south?wrong', [{ table: 'remarks', of: 'group/office-north' }, 'visits'])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
