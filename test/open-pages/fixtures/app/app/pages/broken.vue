<script setup lang="ts">
definePageMeta({ access: 'public' })

throw createError({ statusCode: 500, message: 'Страница упала', fatal: true })
</script>

<template>
  <h1>Не покажется</h1>
</template>
