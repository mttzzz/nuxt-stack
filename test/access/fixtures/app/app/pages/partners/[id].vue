<script setup lang="ts">
definePageMeta({ ability: { name: 'editPartner', params: ['id'] } })
</script>

<template>
  <h1>Партнёр {{ $route.params.id }}</h1>
</template>
