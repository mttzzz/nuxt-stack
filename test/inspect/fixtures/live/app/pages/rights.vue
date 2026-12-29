<script setup lang="ts">
const { data, error } = useLive('rights', ['members', 'seats', 'people', 'teams', 'tasks'])
/* Whoever may not look at it is led away, and is nobody from then on. */
watch(error, async (failed) => {
  if (!failed) return
  document.cookie = 'user=; max-age=0; path=/'
  await navigateTo('/')
})
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
