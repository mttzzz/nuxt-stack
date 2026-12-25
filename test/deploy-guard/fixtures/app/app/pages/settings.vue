<script setup lang="ts">
/* Кроме своего чанка, страница тянет ещё два: макет и именованный middleware. */
definePageMeta({ layout: 'settings', middleware: 'settings' })
</script>

<template>
  <div data-testid="settings">settings release-1</div>
</template>
