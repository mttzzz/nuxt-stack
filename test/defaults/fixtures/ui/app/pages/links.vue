<script setup lang="ts">
onMounted(() => performance.mark('ссылки на экране'))
</script>

<template>
  <UNavigationMenu :items="[{ label: 'пункт меню', to: '/target' }]" />
</template>
