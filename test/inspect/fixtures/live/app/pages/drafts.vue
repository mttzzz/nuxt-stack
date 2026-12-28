<script setup lang="ts">
const { data, dataUpdatedAt } = useLive('drafts', ['drafts'])
/* Somebody else's read at the very moment of the second one. */
let answers = 0
watch(dataUpdatedAt, () => {
  answers += 1
  if (answers === 2) void $fetch('/api/partners')
})
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
