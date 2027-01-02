<script setup lang="ts">
/* The same component for every record. */
definePageMeta({ key: 'steady' })
</script>

<template>
  <main class="p-4">
    <h1>Запись {{ $route.params.id }} {{ $route.query.id }}</h1>
    <RecordForm />
  </main>
</template>
