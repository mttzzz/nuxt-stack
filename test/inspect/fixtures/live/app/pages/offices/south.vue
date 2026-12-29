<script setup lang="ts">
/* Nobody is in this circle: the page renews itself, more often than it has to. */
const { data } = useLive('offices/south', [{ table: 'visits', of: 'group/office-closed' }])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
