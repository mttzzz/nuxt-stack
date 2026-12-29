<script setup lang="ts">
/* Not a manager's page: it leads him away. */
onMounted(() => {
  if (document.cookie.includes('user=manager')) void navigateTo('/')
})
</script>

<template>
  <h1>Сотрудники</h1>
</template>
