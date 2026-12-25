<script setup lang="ts">
/* The HTML has no link to the icon set: the page requests it itself, after it has already shown the screen. */
const { moreIcons } = useRuntimeConfig().public

onMounted(async () => {
  const sets = [import('weight:icons:6'), ...(moreIcons ? [import('weight:flags:10')] : [])]
  Object.assign(globalThis, { icons: await Promise.all(sets) })
})
</script>

<template><i /></template>
