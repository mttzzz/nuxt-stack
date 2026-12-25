<script setup lang="ts">
/* Ссылки на набор значков в HTML нет: страница просит его сама, уже показав экран. */
const { moreIcons } = useRuntimeConfig().public

onMounted(async () => {
  const sets = [import('weight:icons:6'), ...(moreIcons ? [import('weight:flags:10')] : [])]
  Object.assign(globalThis, { icons: await Promise.all(sets) })
})
</script>

<template><i /></template>
