<script setup lang="ts">
definePageMeta({ name: 'home' })

const count = 1
</script>

<template>
  <Price :value="count" />
</template>
