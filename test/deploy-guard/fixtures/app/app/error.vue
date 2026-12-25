<script setup lang="ts">
/* A custom error page, as in the projects: the page itself is in the entry, and it loads a lazy component
   after mounting, a minute later, so as not to interfere with other scenarios. */
const details = ref(false)
onMounted(() => {
  setTimeout(() => {
    details.value = true
  }, 60_000)
})
</script>

<template>
  <LazyDetails v-if="details" />
</template>
